import { Router, type IRouter } from "express";
import { eq, and, gte, lte, desc, sql } from "drizzle-orm";
import {
  db,
  pdMasterClientsTable,
  pdOtherLoansTable,
  pdApplicationsTable,
  pdApplicationDraftsTable,
} from "@workspace/db";
import { requireAnyCaller, requireAdminCaller, getCaller } from "../lib/auth";
import {
  pickField,
  upsertMasterClients,
  extractMasterClientFields,
  CLIENT_NAME_KEYS,
  BRANCH_KEYS,
  STATE_KEYS,
  MFI_CLIENT_ID_KEYS,
  LOAN_ID_KEYS,
} from "../lib/pdMasterClients";
import { upsertOtherLoans } from "../lib/pdOtherLoans";
import {
  getLastSyncStatus,
  getLastOtherLoansSyncStatus,
  runFinfluxFullSync,
} from "../lib/finfluxSync";

const router: IRouter = Router();

/* ---------------- Auth no-ops (legacy hydration calls; harmless) ------- */
router.get("/auth/me", (_req, res) => {
  res.status(401).json({ ok: false });
});
router.post("/auth/logout", (_req, res) => {
  res.json({ ok: true });
});

/* ----------------------------- Master Clients --------------------------- */

router.get("/pd/master-clients", requireAnyCaller, async (_req, res) => {
  const rows = await db.select().from(pdMasterClientsTable).orderBy(desc(pdMasterClientsTable.id));
  res.json(
    rows.map((r) => {
      const d = (r.data ?? {}) as Record<string, unknown>;
      const extracted = extractMasterClientFields(d);
      return {
        id: r.id,
        ...extracted,
        clientId: r.clientId,
        raw: d,
      };
    }),
  );
});

router.post("/pd/master-clients/bulk", requireAdminCaller, async (req, res) => {
  const incoming = Array.isArray(req.body?.rows)
    ? (req.body.rows as Array<Record<string, unknown>>)
    : null;
  if (!incoming) {
    return res.status(400).json({ ok: false, error: "`rows` array required" });
  }
  const result = await upsertMasterClients(incoming);
  if (!result.ok) return res.status(400).json(result);
  res.json(result);
});

// Admin-only — status of the automated Finflux sync (last run outcome).
router.get("/pd/master-clients/sync-status", requireAdminCaller, async (_req, res) => {
  res.json({ ok: true, status: getLastSyncStatus() });
});

// Admin-only — manually trigger the full Finflux sync pipeline immediately
// (Master Clients report, then — once that's done updating the master
// clients table — the Credit Underwriting / Other Loans report). Useful
// for testing or to force a refresh outside the 15-minute schedule.
router.post("/pd/master-clients/sync-now", requireAdminCaller, async (_req, res) => {
  const status = getLastSyncStatus();
  const otherLoansStatus = getLastOtherLoansSyncStatus();
  if (status.state === "running" || otherLoansStatus.state === "running") {
    return res.status(409).json({ ok: false, error: "Sync already in progress" });
  }
  runFinfluxFullSync().catch(() => {
    /* errors are captured in getLastSyncStatus() / getLastOtherLoansSyncStatus() */
  });
  return res.json({ ok: true, started: true });
});

// Single client lookup with trim + case-insensitive Client ID match.
router.get("/pd/master-clients/:clientId", requireAnyCaller, async (req, res) => {
  const cid = String(req.params["clientId"] ?? "").trim();
  if (!cid) return res.status(400).json({ ok: false, error: "clientId required" });
  // Try exact, then case-insensitive
  let rows = await db
    .select()
    .from(pdMasterClientsTable)
    .where(eq(pdMasterClientsTable.clientId, cid))
    .limit(1);
  if (!rows[0]) {
    rows = await db
      .select()
      .from(pdMasterClientsTable)
      .where(sql`lower(${pdMasterClientsTable.clientId}) = lower(${cid})`)
      .limit(1);
  }
  const r = rows[0];
  if (!r) return res.status(404).json({ ok: false, error: "Not found" });
  const d = (r.data ?? {}) as Record<string, unknown>;
  const extracted = extractMasterClientFields(d);
  res.json({
    ok: true,
    client: {
      id: r.id,
      ...extracted,
      clientId: r.clientId,
      raw: d,
    },
  });
});

router.delete("/pd/master-clients/:clientId", requireAdminCaller, async (req, res) => {
  const cid = String(req.params["clientId"] ?? "");
  await db.delete(pdMasterClientsTable).where(eq(pdMasterClientsTable.clientId, cid));
  res.json({ ok: true });
});

/* ------------------------------ Other Loans ----------------------------- */

router.get("/pd/other-loans", requireAnyCaller, async (req, res) => {
  const clientId = String(req.query["clientId"] ?? "").trim();
  let rows;
  if (clientId) {
    rows = await db
      .select()
      .from(pdOtherLoansTable)
      .where(eq(pdOtherLoansTable.clientId, clientId));
  } else {
    rows = await db.select().from(pdOtherLoansTable).orderBy(desc(pdOtherLoansTable.id));
  }
  res.json(rows.map((r) => ({ id: r.id, clientId: r.clientId, ...r.data })));
});

// Existing rows for a given Client ID are replaced with the new upload data;
// rows for Client IDs not present in the upload are left untouched (no
// whole-table "replace" option — matches the automated Credit Underwriting
// sync behavior).
router.post("/pd/other-loans/bulk", requireAdminCaller, async (req, res) => {
  const incoming = Array.isArray(req.body?.rows)
    ? (req.body.rows as Array<Record<string, unknown>>)
    : null;
  if (!incoming) {
    return res.status(400).json({ ok: false, error: "`rows` array required" });
  }
  const result = await upsertOtherLoans(incoming);
  if (!result.ok) return res.status(400).json(result);
  return res.json(result);
});

// Admin-only — status of the automated Credit Underwriting (Other Loans)
// Finflux sync (last run outcome).
router.get("/pd/other-loans/sync-status", requireAdminCaller, async (_req, res) => {
  res.json({ ok: true, status: getLastOtherLoansSyncStatus() });
});

/* ------------------------------ Draft (per user) ----------------------- */

router.get("/pd/draft", requireAnyCaller, async (req, res) => {
  const c = getCaller(req);
  const rows = await db
    .select()
    .from(pdApplicationDraftsTable)
    .where(eq(pdApplicationDraftsTable.ownerUid, c.uid))
    .limit(1);
  if (!rows[0]) return res.json({ ok: true, draft: null });
  res.json({
    ok: true,
    draft: { payload: rows[0].payload, photos: rows[0].photos, updatedAt: rows[0].updatedAt },
  });
});

router.put("/pd/draft", requireAnyCaller, async (req, res) => {
  const c = getCaller(req);
  const payload = (req.body?.payload ?? {}) as Record<string, unknown>;
  const photos = Array.isArray(req.body?.photos)
    ? (req.body.photos as Array<Record<string, unknown>>)
    : [];
  const updatedAt = Date.now();
  const existing = await db
    .select({ uid: pdApplicationDraftsTable.ownerUid })
    .from(pdApplicationDraftsTable)
    .where(eq(pdApplicationDraftsTable.ownerUid, c.uid))
    .limit(1);
  if (existing[0]) {
    await db
      .update(pdApplicationDraftsTable)
      .set({ payload, photos, updatedAt })
      .where(eq(pdApplicationDraftsTable.ownerUid, c.uid));
  } else {
    await db.insert(pdApplicationDraftsTable).values({
      ownerUid: c.uid,
      payload,
      photos,
      updatedAt,
    });
  }
  res.json({ ok: true, updatedAt });
});

router.delete("/pd/draft", requireAnyCaller, async (req, res) => {
  const c = getCaller(req);
  await db.delete(pdApplicationDraftsTable).where(eq(pdApplicationDraftsTable.ownerUid, c.uid));
  res.json({ ok: true });
});

/* ------------------------------ Applications --------------------------- */

function genId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

router.get("/pd/applications", requireAnyCaller, async (req, res) => {
  const c = getCaller(req);
  const status = String(req.query["status"] ?? "").trim();
  const from = String(req.query["from"] ?? "").trim();
  const to = String(req.query["to"] ?? "").trim();
  const wheres = [] as ReturnType<typeof eq>[];
  if (c.role !== "admin") {
    wheres.push(eq(pdApplicationsTable.ownerUid, c.uid));
  }
  if (status) wheres.push(eq(pdApplicationsTable.status, status));
  if (from) {
    const t = new Date(from).getTime();
    if (!Number.isNaN(t)) wheres.push(gte(pdApplicationsTable.submittedAt, t));
  }
  if (to) {
    const t = new Date(to).getTime() + 24 * 60 * 60 * 1000 - 1;
    if (!Number.isNaN(t)) wheres.push(lte(pdApplicationsTable.submittedAt, t));
  }
  const rows = wheres.length
    ? await db
        .select()
        .from(pdApplicationsTable)
        .where(and(...wheres))
        .orderBy(desc(pdApplicationsTable.submittedAt))
    : await db
        .select()
        .from(pdApplicationsTable)
        .orderBy(desc(pdApplicationsTable.submittedAt));
  res.json(rows);
});

router.post("/pd/applications", requireAnyCaller, async (req, res) => {
  const c = getCaller(req);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const payload = (body["payload"] ?? body) as Record<string, unknown>;
  const photos = Array.isArray(body["photos"])
    ? (body["photos"] as Array<Record<string, unknown>>)
    : [];
  const clientId = String(payload["clientId"] ?? payload["a_clientId"] ?? "").trim();
  const clientName = String(payload["name"] ?? payload["a_name"] ?? "").trim();
  if (!clientId) return res.status(400).json({ ok: false, error: "clientId required" });

  // A client can have only one active submission at a time. Returned or
  // reopened applications are intentionally allowed to be submitted again.
  const existingRows = await db
    .select()
    .from(pdApplicationsTable)
    .where(sql`lower(${pdApplicationsTable.clientId}) = lower(${clientId})`)
    .orderBy(desc(pdApplicationsTable.submittedAt));
  const latest = existingRows[0];
  if (
    latest &&
    latest.status !== "Returned" &&
    latest.status !== "Reopened" &&
    (latest.ownerUid === c.uid ||
      String(latest.ownerBranch || "").toLowerCase() ===
        String(c.branch || "").toLowerCase())
  ) {
    return res.status(409).json({
      ok: false,
      error: "This client has already been submitted and is locked until an admin returns it.",
      applicationId: latest.id,
    });
  }

  // Employee identity is server-owned so every submitted client carries the
  // actual logged-in submitter, even if an old draft had stale employee fields.
  const submittedPayload = {
    ...payload,
    emp_name: c.name,
    emp_code: c.uid,
    emp_branch: c.branch,
    emp_date:
      String(payload["emp_date"] ?? "").trim() ||
      new Date().toISOString().slice(0, 10),
  };
  const app = {
    id: genId(),
    ownerUid: c.uid,
    ownerName: c.name,
    ownerBranch: c.branch,
    clientId,
    clientName,
    status: "Pending",
    payload: submittedPayload,
    photos,
    submittedAt: Date.now(),
  };
  await db.insert(pdApplicationsTable).values(app);
  // Clear the draft after a successful submit
  await db.delete(pdApplicationDraftsTable).where(eq(pdApplicationDraftsTable.ownerUid, c.uid));
  res.json({ ok: true, application: app });
});

// User-facing client lookup. It returns the latest submitted snapshot for the
// searched client so a second search never reuses a different client's draft.
// Only the original owner or a user from the same branch can see the snapshot.
// Keep this route before /pd/applications/:id so "by-client" is not treated as
// an application id.
router.get("/pd/applications/by-client/:clientId", requireAnyCaller, async (req, res) => {
  const c = getCaller(req);
  const clientId = String(req.params["clientId"] ?? "").trim();
  if (!clientId) return res.status(400).json({ ok: false, error: "clientId required" });

  const rows = await db
    .select()
    .from(pdApplicationsTable)
    .where(sql`lower(${pdApplicationsTable.clientId}) = lower(${clientId})`)
    .orderBy(desc(pdApplicationsTable.submittedAt));
  const app = rows.find(
    (row) =>
      c.role === "admin" ||
      row.ownerUid === c.uid ||
      String(row.ownerBranch || "").toLowerCase() ===
        String(c.branch || "").toLowerCase(),
  );
  res.json({ ok: true, application: app ?? null });
});

router.get("/pd/applications/:id", requireAnyCaller, async (req, res) => {
  const c = getCaller(req);
  const id = String(req.params["id"] ?? "");
  const rows = await db
    .select()
    .from(pdApplicationsTable)
    .where(eq(pdApplicationsTable.id, id))
    .limit(1);
  const app = rows[0];
  if (!app) return res.status(404).json({ ok: false, error: "Not found" });
  if (c.role !== "admin" && app.ownerUid !== c.uid) {
    return res.status(403).json({ ok: false, error: "Not allowed" });
  }
  res.json({ ok: true, application: app });
});

// Comprehensive "client-wise" view — returns the application + the master
// client roster row + all admin-uploaded other loans for that Client ID.
// Powers the admin dashboard's "View" modal so admins can see *every*
// table/source in one place per client.
router.get("/pd/applications/:id/full", requireAdminCaller, async (req, res) => {
  const id = String(req.params["id"] ?? "");
  const appRows = await db
    .select()
    .from(pdApplicationsTable)
    .where(eq(pdApplicationsTable.id, id))
    .limit(1);
  const app = appRows[0];
  if (!app) return res.status(404).json({ ok: false, error: "Not found" });

  // Master client lookup (case-insensitive)
  let masterRow = (
    await db
      .select()
      .from(pdMasterClientsTable)
      .where(eq(pdMasterClientsTable.clientId, app.clientId))
      .limit(1)
  )[0];
  if (!masterRow) {
    masterRow = (
      await db
        .select()
        .from(pdMasterClientsTable)
        .where(sql`lower(${pdMasterClientsTable.clientId}) = lower(${app.clientId})`)
        .limit(1)
    )[0];
  }
  const masterClient = masterRow
    ? (() => {
        const d = (masterRow.data ?? {}) as Record<string, unknown>;
        return {
          id: masterRow.id,
          clientId: masterRow.clientId,
          clientName: pickField(d, CLIENT_NAME_KEYS),
          branch: pickField(d, BRANCH_KEYS),
          state: pickField(d, STATE_KEYS),
          ...d,
        };
      })()
    : null;

  // Other loans for this client (admin uploaded)
  const otherLoanRows = await db
    .select()
    .from(pdOtherLoansTable)
    .where(eq(pdOtherLoansTable.clientId, app.clientId));
  const adminOtherLoans = otherLoanRows.map((r) => ({
    id: r.id,
    clientId: r.clientId,
    ...(r.data as Record<string, unknown>),
  }));

  res.json({
    ok: true,
    application: app,
    masterClient,
    adminOtherLoans,
  });
});

router.post("/pd/applications/:id/status", requireAdminCaller, async (req, res) => {
  const id = String(req.params["id"] ?? "");
  const status = String(req.body?.status ?? "").trim();
  const remarks = String(req.body?.remarks ?? "").trim();
  if (!status) return res.status(400).json({ ok: false, error: "status required" });
  const result = await db
    .update(pdApplicationsTable)
    .set({ status, remarks, decidedAt: Date.now() })
    .where(eq(pdApplicationsTable.id, id))
    .returning();
  if (!result[0]) return res.status(404).json({ ok: false, error: "Not found" });
  res.json({ ok: true, application: result[0] });
});

/* Admin: send a submitted application back to the user with remarks so the
 * user can edit it. This sets status="Returned" + remarks. The user sees
 * it in their branch list and clicks "Edit & Resubmit" which calls the
 * /reopen endpoint below. */
router.post("/pd/applications/:id/return", requireAdminCaller, async (req, res) => {
  const id = String(req.params["id"] ?? "");
  const remarks = String(req.body?.remarks ?? "").trim();
  if (!remarks) return res.status(400).json({ ok: false, error: "remarks required" });
  const result = await db
    .update(pdApplicationsTable)
    .set({ status: "Returned", remarks, decidedAt: Date.now() })
    .where(eq(pdApplicationsTable.id, id))
    .returning();
  if (!result[0]) return res.status(404).json({ ok: false, error: "Not found" });
  res.json({ ok: true, application: result[0] });
});

/* User: pull a "Returned" application back into their draft so they can
 * edit and resubmit. Allowed only for the original owner OR another user
 * from the same branch (so a branch teammate can pick it up if needed). */
router.post("/pd/applications/:id/reopen", requireAnyCaller, async (req, res) => {
  const c = getCaller(req);
  const id = String(req.params["id"] ?? "");
  const rows = await db
    .select()
    .from(pdApplicationsTable)
    .where(eq(pdApplicationsTable.id, id))
    .limit(1);
  const app = rows[0];
  if (!app) return res.status(404).json({ ok: false, error: "Not found" });
  if (
    c.role !== "admin" &&
    app.ownerUid !== c.uid &&
    String(app.ownerBranch || "").toLowerCase() !==
      String(c.branch || "").toLowerCase()
  ) {
    return res.status(403).json({ ok: false, error: "Not allowed" });
  }
  if (app.status !== "Returned" && app.status !== "Reopened") {
    return res
      .status(400)
      .json({ ok: false, error: "Only Returned applications can be reopened" });
  }
  const updatedAt = Date.now();
  // Move payload+photos into the caller's draft (overwrite existing draft).
  const existing = await db
    .select({ uid: pdApplicationDraftsTable.ownerUid })
    .from(pdApplicationDraftsTable)
    .where(eq(pdApplicationDraftsTable.ownerUid, c.uid))
    .limit(1);
  if (existing[0]) {
    await db
      .update(pdApplicationDraftsTable)
      .set({ payload: app.payload, photos: app.photos, updatedAt })
      .where(eq(pdApplicationDraftsTable.ownerUid, c.uid));
  } else {
    await db.insert(pdApplicationDraftsTable).values({
      ownerUid: c.uid,
      payload: app.payload,
      photos: app.photos,
      updatedAt,
    });
  }
  // Mark the application as "Reopened" so it doesn't keep showing in the
  // branch list as a pending action item.
  await db
    .update(pdApplicationsTable)
    .set({ status: "Reopened", decidedAt: Date.now() })
    .where(eq(pdApplicationsTable.id, id));
  res.json({ ok: true, draft: { payload: app.payload, photos: app.photos, updatedAt } });
});

/* User-facing list for "My Branch Clients" tab in the user portal.
 * Same shape as /pd/dashboard-clients but always filtered to the caller's
 * branch (admins see ALL rows when no ?branch= filter is given, or a
 * specific branch with ?branch=...). */
router.get("/pd/branch-clients", requireAnyCaller, async (req, res) => {
  const c = getCaller(req);
  const branchQuery = String(req.query["branch"] ?? "").trim();
  const targetBranch =
    c.role === "admin" ? branchQuery : c.branch ?? "";
  const branchLc = targetBranch.toLowerCase();

  const masters = await db
    .select()
    .from(pdMasterClientsTable)
    .orderBy(desc(pdMasterClientsTable.id));

  const apps = await db
    .select()
    .from(pdApplicationsTable)
    .orderBy(desc(pdApplicationsTable.submittedAt));

  const latestByCid = new Map<string, (typeof apps)[number]>();
  for (const a of apps) {
    const key = a.clientId.toLowerCase();
    if (!latestByCid.has(key)) latestByCid.set(key, a);
  }

  const seenMasterCids = new Set<string>();
  const rows = masters
    .map((m) => {
      const d = (m.data ?? {}) as Record<string, unknown>;
      const key = m.clientId.toLowerCase();
      seenMasterCids.add(key);
      const app = latestByCid.get(key) ?? null;
      const masterBranch = pickField(d, BRANCH_KEYS);
      const ilFromMaster = pickField(d, MFI_CLIENT_ID_KEYS);
      const ilClientId = app
        ? String((app.payload as Record<string, unknown>)["ilClientId"] ?? "") ||
          ilFromMaster
        : ilFromMaster;
      const loanIdFromMaster = pickField(d, LOAN_ID_KEYS);
      const loanId = app
        ? String((app.payload as Record<string, unknown>)["loanId"] ?? "") ||
          loanIdFromMaster
        : loanIdFromMaster;
      const decision = app
        ? String((app.payload as Record<string, unknown>)["decision"] ?? "")
        : "";
      return {
        clientId: m.clientId,
        ilClientId,
        loanId,
        clientName: pickField(d, CLIENT_NAME_KEYS) || (app?.clientName ?? ""),
        branch: masterBranch || (app?.ownerBranch ?? ""),
        state: pickField(d, STATE_KEYS),
        uploadedAt: m.createdAt,
        pdStatus: app ? "Done" : "Pending",
        application: app
          ? {
              id: app.id,
              ownerUid: app.ownerUid,
              ownerName: app.ownerName,
              ownerBranch: app.ownerBranch,
              status: app.status,
              decision,
              remarks: app.remarks ?? "",
              submittedAt: app.submittedAt,
              decidedAt: app.decidedAt,
            }
          : null,
      };
    })
    .filter((r) => {
      if (!branchLc) return true; // admin without filter
      const rb = (r.branch ?? "").toLowerCase();
      const ab = (r.application?.ownerBranch ?? "").toLowerCase();
      return rb === branchLc || ab === branchLc;
    });

  // Orphan apps (Client ID not in master) — include if owner branch matches.
  const orphans = apps
    .filter((a) => !seenMasterCids.has(a.clientId.toLowerCase()))
    .filter(
      (a) => !branchLc || (a.ownerBranch ?? "").toLowerCase() === branchLc,
    )
    .map((app) => {
      const p = app.payload as Record<string, unknown>;
      return {
        clientId: app.clientId,
        ilClientId: String(p["ilClientId"] ?? ""),
        loanId: String(p["loanId"] ?? ""),
        clientName: app.clientName,
        branch: String(p["branch"] ?? "") || app.ownerBranch,
        state: String(p["state"] ?? ""),
        uploadedAt: app.submittedAt,
        pdStatus: "Done" as const,
        application: {
          id: app.id,
          ownerUid: app.ownerUid,
          ownerName: app.ownerName,
          ownerBranch: app.ownerBranch,
          status: app.status,
          decision: String(p["decision"] ?? ""),
          remarks: app.remarks ?? "",
          submittedAt: app.submittedAt,
          decidedAt: app.decidedAt,
        },
      };
    });

  const merged = [...rows, ...orphans].sort(
    (a, b) =>
      (b.application?.submittedAt ?? b.uploadedAt) -
      (a.application?.submittedAt ?? a.uploadedAt),
  );

  const totals = {
    totalClients: merged.length,
    pdPending: merged.filter((r) => r.pdStatus === "Pending").length,
    pdDone: merged.filter((r) => r.pdStatus === "Done").length,
    returned: merged.filter((r) => r.application?.status === "Returned").length,
    approved: merged.filter((r) => r.application?.status === "Approved").length,
    rejected: merged.filter((r) => r.application?.status === "Rejected").length,
  };

  res.json({ ok: true, branch: targetBranch, rows: merged, totals });
});

/* ------------------------- Unified Dashboard List ----------------------
 * Returns ALL master clients (admin upload), LEFT JOINed with their latest
 * PD application (if any). Powers the admin dashboard so every uploaded
 * client is visible — those without a submission show as "PD Pending",
 * those with a submission show the latest application status / decision.
 */
router.get("/pd/dashboard-clients", requireAdminCaller, async (_req, res) => {
  const masters = await db
    .select()
    .from(pdMasterClientsTable)
    .orderBy(desc(pdMasterClientsTable.id));

  const apps = await db
    .select()
    .from(pdApplicationsTable)
    .orderBy(desc(pdApplicationsTable.submittedAt));

  // Latest application per (case-insensitive) Client ID
  const latestByCid = new Map<string, (typeof apps)[number]>();
  for (const a of apps) {
    const key = a.clientId.toLowerCase();
    if (!latestByCid.has(key)) latestByCid.set(key, a);
  }

  // Master row → unified client object
  const seenMasterCids = new Set<string>();
  const rows = masters.map((m) => {
    const d = (m.data ?? {}) as Record<string, unknown>;
    const key = m.clientId.toLowerCase();
    seenMasterCids.add(key);
    const app = latestByCid.get(key) ?? null;
    const ilFromMaster = pickField(d, MFI_CLIENT_ID_KEYS);
    const ilClientId = app
      ? String((app.payload as Record<string, unknown>)["ilClientId"] ?? "") ||
        ilFromMaster
      : ilFromMaster;
    const loanIdFromMaster = pickField(d, LOAN_ID_KEYS);
    const loanId = app
      ? String((app.payload as Record<string, unknown>)["loanId"] ?? "") ||
        loanIdFromMaster
      : loanIdFromMaster;
    const applied = app
      ? Number(
          String(
            (app.payload as Record<string, unknown>)["ei_applied"] ?? "",
          ).replace(/[^0-9.]/g, ""),
        ) || 0
      : 0;
    const decision = app
      ? String((app.payload as Record<string, unknown>)["decision"] ?? "")
      : "";
    return {
      source: "master" as const,
      // master identifiers
      masterId: m.id,
      clientId: m.clientId,
      ilClientId,
      loanId,
      clientName: pickField(d, CLIENT_NAME_KEYS) || (app?.clientName ?? ""),
      branch: pickField(d, BRANCH_KEYS),
      state: pickField(d, STATE_KEYS),
      uploadedAt: m.createdAt,
      master: { id: m.id, clientId: m.clientId, ...d },
      // pd derived
      pdStatus: app ? "Done" : "Pending", // submission status
      application: app
        ? {
            id: app.id,
            ownerUid: app.ownerUid,
            ownerName: app.ownerName,
            ownerBranch: app.ownerBranch,
            status: app.status,
            decision,
            remarks: app.remarks ?? "",
            submittedAt: app.submittedAt,
            decidedAt: app.decidedAt,
            appliedAmount: applied,
          }
        : null,
    };
  });

  // Also surface any applications whose Client ID is NOT in the master
  // roster — admins still need to see/decide on them.
  const orphans = apps
    .filter((a) => !seenMasterCids.has(a.clientId.toLowerCase()))
    .map((app) => {
      const p = app.payload as Record<string, unknown>;
      const applied =
        Number(String(p["ei_applied"] ?? "").replace(/[^0-9.]/g, "")) || 0;
      return {
        source: "application" as const,
        masterId: null,
        clientId: app.clientId,
        ilClientId: String(p["ilClientId"] ?? ""),
        loanId: String(p["loanId"] ?? ""),
        clientName: app.clientName,
        branch: String(p["branch"] ?? "") || app.ownerBranch,
        state: String(p["state"] ?? ""),
        uploadedAt: app.submittedAt,
        master: null,
        pdStatus: "Done" as const,
        application: {
          id: app.id,
          ownerUid: app.ownerUid,
          ownerName: app.ownerName,
          ownerBranch: app.ownerBranch,
          status: app.status,
          decision: String(p["decision"] ?? ""),
          remarks: app.remarks ?? "",
          submittedAt: app.submittedAt,
          decidedAt: app.decidedAt,
          appliedAmount: applied,
        },
      };
    });

  const merged = [...rows, ...orphans].sort(
    (a, b) =>
      (b.application?.submittedAt ?? b.uploadedAt) -
      (a.application?.submittedAt ?? a.uploadedAt),
  );

  // Roll-ups for the stat cards
  const totals = {
    totalClients: merged.length,
    pdPending: merged.filter((r) => r.pdStatus === "Pending").length,
    pdDone: merged.filter((r) => r.pdStatus === "Done").length,
    approved: merged.filter((r) => r.application?.status === "Approved").length,
    rejected: merged.filter((r) => r.application?.status === "Rejected").length,
    onHold: merged.filter((r) => r.application?.status === "On Hold").length,
    pendingReview: merged.filter(
      (r) => r.pdStatus === "Done" && r.application?.status === "Pending",
    ).length,
  };

  res.json({ ok: true, rows: merged, totals });
});

/* ------------------------------ Stats / Dashboard ---------------------- */

router.get("/pd/applications-stats", requireAdminCaller, async (_req, res) => {
  // Status breakdown
  const byStatus = await db
    .select({
      status: pdApplicationsTable.status,
      count: sql<number>`count(*)::int`.as("count"),
    })
    .from(pdApplicationsTable)
    .groupBy(pdApplicationsTable.status);

  // Branch breakdown (top branches by submission count)
  const byBranch = await db
    .select({
      branch: pdApplicationsTable.ownerBranch,
      count: sql<number>`count(*)::int`.as("count"),
    })
    .from(pdApplicationsTable)
    .groupBy(pdApplicationsTable.ownerBranch)
    .orderBy(sql`count(*) desc`)
    .limit(8);

  // PD Decision (Pass / Fail) breakdown from JSON payload
  const byDecision = await db
    .select({
      decision: sql<string>`coalesce(${pdApplicationsTable.payload}->>'decision', '')`.as("decision"),
      count: sql<number>`count(*)::int`.as("count"),
    })
    .from(pdApplicationsTable)
    .groupBy(sql`coalesce(${pdApplicationsTable.payload}->>'decision', '')`);

  // Daily trend — last 14 days
  const since = Date.now() - 14 * 24 * 60 * 60 * 1000;
  const recent = await db
    .select({
      submittedAt: pdApplicationsTable.submittedAt,
      applied: sql<string>`coalesce(${pdApplicationsTable.payload}->>'ei_applied', '0')`.as("applied"),
    })
    .from(pdApplicationsTable)
    .where(gte(pdApplicationsTable.submittedAt, since));
  const byDayMap = new Map<string, number>();
  let totalApplied = 0;
  let recentCount = 0;
  for (const r of recent) {
    const d = new Date(r.submittedAt);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    byDayMap.set(key, (byDayMap.get(key) ?? 0) + 1);
    const amt = Number(String(r.applied).replace(/[^0-9.]/g, "")) || 0;
    totalApplied += amt;
    recentCount++;
  }
  const byDay = Array.from(byDayMap.entries())
    .map(([date, count]) => ({ date, count }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));

  // Total submitted today
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const todayCount = await db.$count(
    pdApplicationsTable,
    gte(pdApplicationsTable.submittedAt, startOfDay.getTime()),
  );

  res.json({
    ok: true,
    byStatus,
    byBranch,
    byDecision,
    byDay,
    totals: {
      todayCount,
      recentCount,
      recentAppliedAmount: totalApplied,
    },
  });
});

export default router;
