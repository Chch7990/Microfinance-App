import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable, DEFAULT_PASSWORD, type AppUser } from "@workspace/db";
import { adminSessions } from "../lib/sessions";

// Public fields — password is never sent to the client. Admins can reset
// a forgotten password back to the default via /users/:uid/reset-password.
function toPublic(u: AppUser) {
  return {
    uid: u.uid,
    name: u.name,
    email: u.email,
    branch: u.branch,
    role: u.role,
    mustChangePassword: u.mustChangePassword,
    createdAt: u.createdAt,
  };
}

const router: IRouter = Router();

type Role = "user" | "admin";

function normalizeRole(v: unknown): Role {
  return v === "admin" ? "admin" : "user";
}

async function readUsers(): Promise<AppUser[]> {
  return db.select().from(usersTable);
}

async function findUserByEmail(email: string): Promise<AppUser | undefined> {
  const rows = await db.select().from(usersTable).where(eq(usersTable.email, email)).limit(1);
  return rows[0];
}

function isValidEmail(s: unknown): s is string {
  return typeof s === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

function normalizeEmail(s: unknown): string {
  return (typeof s === "string" ? s : "").trim().toLowerCase();
}

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const auth = req.header("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const sess = token ? adminSessions.get(token) : undefined;
  if (!sess) {
    res.status(401).json({ ok: false, error: "Admin login required" });
    return;
  }
  next();
}

// Public — used by the wrapper login screen to check whether an email is allowed
router.get("/users/lookup", async (req, res) => {
  const email = normalizeEmail(req.query["email"]);
  if (!isValidEmail(email)) {
    return res.status(400).json({ ok: false, error: "Invalid email" });
  }
  const u = await findUserByEmail(email);
  if (!u) return res.json({ ok: true, exists: false });
  return res.json({
    ok: true,
    exists: true,
    user: toPublic(u),
  });
});

// Admin-only — list all managed users
router.get("/users", requireAdmin, async (_req, res) => {
  const users = (await readUsers()).sort((a, b) => b.createdAt - a.createdAt).map(toPublic);
  res.json({ ok: true, users });
});

// Admin-only — create one user
router.post("/users", requireAdmin, async (req, res) => {
  const uid = (req.body?.uid ?? "").toString().trim();
  const name = (req.body?.name ?? "").toString().trim();
  const email = normalizeEmail(req.body?.email);
  const branch = (req.body?.branch ?? "").toString().trim() || "—";
  const role = normalizeRole(req.body?.role);

  if (!uid) return res.status(400).json({ ok: false, error: "User ID required" });
  if (!name) return res.status(400).json({ ok: false, error: "Name required" });
  if (!isValidEmail(email))
    return res.status(400).json({ ok: false, error: "Valid email required" });

  const existingByEmail = await findUserByEmail(email);
  if (existingByEmail) {
    return res.status(409).json({ ok: false, error: "Email already registered" });
  }
  const existingByUid = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.uid, uid))
    .limit(1);
  if (existingByUid[0]) {
    return res.status(409).json({ ok: false, error: "User ID already exists" });
  }

  const [user] = await db
    .insert(usersTable)
    .values({
      uid,
      name,
      email,
      branch,
      role,
      password: DEFAULT_PASSWORD,
      mustChangePassword: true,
      createdAt: Date.now(),
    })
    .returning();
  res.json({ ok: true, user: toPublic(user!) });
});

// Admin-only — delete a user
router.delete("/users/:uid", requireAdmin, async (req, res) => {
  const uid = (req.params["uid"] ?? "").toString();
  const deleted = await db.delete(usersTable).where(eq(usersTable.uid, uid)).returning();
  if (deleted.length === 0) {
    return res.status(404).json({ ok: false, error: "Not found" });
  }
  res.json({ ok: true });
});

// Admin-only — reset a user's password back to the default. This is the
// only recourse for a locked-out user since there's no forgot-password flow.
router.post("/users/:uid/reset-password", requireAdmin, async (req, res) => {
  const uid = (req.params["uid"] ?? "").toString();
  const [updated] = await db
    .update(usersTable)
    .set({ password: DEFAULT_PASSWORD, mustChangePassword: true })
    .where(eq(usersTable.uid, uid))
    .returning();
  if (!updated) {
    return res.status(404).json({ ok: false, error: "Not found" });
  }
  res.json({ ok: true, user: toPublic(updated) });
});

// Admin-only — bulk upload (replace or append based on `mode`)
router.post("/users/bulk", requireAdmin, async (req, res) => {
  const mode = (req.body?.mode ?? "append").toString();
  const incoming = Array.isArray(req.body?.users) ? req.body.users : null;
  if (!incoming) {
    return res.status(400).json({ ok: false, error: "`users` array required" });
  }

  const cleaned: {
    uid: string;
    name: string;
    email: string;
    branch: string;
    role: Role;
    password: string;
    mustChangePassword: boolean;
    createdAt: number;
  }[] = [];
  const errors: { row: number; reason: string }[] = [];
  incoming.forEach((row: unknown, i: number) => {
    const r = (row ?? {}) as Record<string, unknown>;
    const uid = (r["uid"] ?? r["UID"] ?? r["User ID"] ?? r["user_id"] ?? "").toString().trim();
    const name = (r["name"] ?? r["Name"] ?? "").toString().trim();
    const email = normalizeEmail(r["email"] ?? r["Email"]);
    const branch = (r["branch"] ?? r["Branch"] ?? "—").toString().trim() || "—";
    const role = normalizeRole(r["role"] ?? r["Role"]);
    if (!uid) return errors.push({ row: i + 1, reason: "Missing User ID" });
    if (!name) return errors.push({ row: i + 1, reason: "Missing Name" });
    if (!isValidEmail(email)) return errors.push({ row: i + 1, reason: "Invalid email" });
    cleaned.push({
      uid,
      name,
      email,
      branch,
      role,
      password: DEFAULT_PASSWORD,
      mustChangePassword: true,
      createdAt: Date.now(),
    });
  });

  if (mode === "replace") {
    await db.delete(usersTable);
  }

  const existing = mode === "replace" ? [] : await readUsers();
  const seenEmails = new Set(existing.map((u) => u.email));
  const seenUids = new Set(existing.map((u) => u.uid.toLowerCase()));

  let added = 0;
  let skipped = 0;
  const toInsert: typeof cleaned = [];
  for (const u of cleaned) {
    if (seenEmails.has(u.email) || seenUids.has(u.uid.toLowerCase())) {
      skipped++;
      continue;
    }
    seenEmails.add(u.email);
    seenUids.add(u.uid.toLowerCase());
    toInsert.push(u);
    added++;
  }

  if (toInsert.length > 0) {
    await db.insert(usersTable).values(toInsert);
  }

  const total = existing.length + added;
  res.json({ ok: true, added, skipped, errors, total });
});

export default router;
export { readUsers, findUserByEmail };
export type { Role };
