import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import PdLayout, { PdSidebarItem, PdSidebarLabel } from "./PdLayout";
import type { SessionUser } from "../../lib/session";
import { apiDelete, apiGet, apiPost, apiPut } from "../../lib/api";
import { showToast } from "../../components/Toast";
import {
  emptyPayload,
  PD_SECTIONS,
  type PdPayload,
  type PdSection,
  type PhotoEntry,
  type PdMasterClient,
  type PdApplication,
} from "./types";
import { calcEligibility, inr } from "./eligibility";

export default function PdUserApp({ session }: { session: SessionUser }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<"form" | "branch">("form");
  const [section, setSection] = useState<PdSection>("clientSearch");
  const [payload, setPayload] = useState<PdPayload>(emptyPayload);
  const [photos, setPhotos] = useState<PhotoEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [selectedApplication, setSelectedApplication] = useState<PdApplication | null>(null);
  const isLocked =
    !!selectedApplication &&
    !["Returned", "Reopened"].includes(selectedApplication.status);
  // Rows appended via the "Add Row" button are the only ones removable —
  // they're always appended at the end, so this just tracks how many of
  // the trailing otherLoans rows are user-added (reset to 0 whenever the
  // list is loaded/replaced wholesale, e.g. draft load or client autofill).
  const [addedLoanCount, setAddedLoanCount] = useState(0);

  // -- Load draft once --
  const draftQ = useQuery({
    queryKey: ["pd", "draft"],
    queryFn: () =>
      apiGet<{ ok: boolean; draft: { payload: PdPayload; photos: PhotoEntry[]; updatedAt: number } | null }>(
        "/pd/draft",
      ),
  });

  useEffect(() => {
    if (!draftQ.data || loaded) return;
    if (draftQ.data.draft) {
      setPayload({ ...emptyPayload, ...draftQ.data.draft.payload });
      setPhotos(draftQ.data.draft.photos ?? []);
      setSavedAt(draftQ.data.draft.updatedAt);
      setAddedLoanCount(0);
    } else {
      setPayload((p) => ({
        ...p,
        emp_name: session.name,
        emp_code: session.uid,
        emp_branch: session.branch,
        emp_date: new Date().toISOString().slice(0, 10),
      }));
    }
    setLoaded(true);
  }, [draftQ.data, loaded, session]);

  // -- Autosave (debounced) --
  const saveTimer = useRef<number | null>(null);
  const suppressAutosave = useRef(false);
  const saveMut = useMutation({
    mutationFn: (body: { payload: PdPayload; photos: PhotoEntry[] }) =>
      apiPut<{ ok: boolean; updatedAt: number }>("/pd/draft", body),
    onSuccess: (j) => setSavedAt(j.updatedAt),
  });

  useEffect(() => {
    if (!loaded || isLocked) return;
    if (suppressAutosave.current) {
      suppressAutosave.current = false;
      return;
    }
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveMut.mutate({ payload, photos });
    }, 1000);
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload, photos, loaded]);

  function update<K extends keyof PdPayload>(key: K, value: PdPayload[K]) {
    if (
      key !== "clientId" &&
      selectedApplication &&
      !["Returned", "Reopened"].includes(selectedApplication.status)
    ) {
      return;
    }
    setPayload((p) => ({ ...p, [key]: value }));
  }

  // -- Master client lookup --
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchMsg, setSearchMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [resubmittingId, setResubmittingId] = useState<string | null>(null);

  async function doSearch() {
    if (!payload.clientId.trim()) {
      setSearchMsg({ kind: "err", text: "Client ID required" });
      return;
    }
    setSearchBusy(true);
    setSearchMsg(null);
    suppressAutosave.current = true;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    try {
      const target = payload.clientId.trim();
      const [masters, applicationResult] = await Promise.all([
        apiGet<PdMasterClient[]>("/pd/master-clients"),
        apiGet<{ ok: boolean; application: PdApplication | null }>(
          `/pd/applications/by-client/${encodeURIComponent(target)}`,
        ),
      ]);
      const found = masters.find(
        (m) => String(m.clientId).trim().toLowerCase() === target.toLowerCase(),
      );
      if (!found) {
        setSearchMsg({
          kind: "err",
          text: `❌ Client ID ${payload.clientId} not in master roster (${masters.length} clients loaded)`,
        });
        return;
      }

      const existingApplication = applicationResult.application;
      // The draft belongs to the current browser user, not to a client. Once
      // a client is selected, remove the previous client's draft so its
      // manual fields cannot be reused by the next search.
      await apiDelete("/pd/draft");
      setSelectedApplication(existingApplication);

      // Always start a new client from a clean payload. A submitted
      // application is the exception: its stored snapshot must be shown
      // exactly as submitted, without applying current master data over it.
      if (existingApplication) {
        setPayload({ ...emptyPayload, ...existingApplication.payload });
        setPhotos(existingApplication.photos ?? []);
        setSavedAt(existingApplication.submittedAt);
        setAddedLoanCount(0);
        setSearchMsg({
          kind: "ok",
          text:
            existingApplication.status === "Returned" ||
            existingApplication.status === "Reopened"
              ? `✅ Returned data loaded for ${existingApplication.clientName || target} · you can edit and resubmit`
              : `✅ Submitted data loaded for ${existingApplication.clientName || target} · ${existingApplication.status} · Editing is locked until admin returns it.`,
        });
        return;
      }

      const cleanPayload: PdPayload = {
        ...emptyPayload,
        clientId: target,
        emp_name: session.name,
        emp_code: session.uid,
        emp_branch: session.branch,
        emp_date: new Date().toISOString().slice(0, 10),
      };
      setPayload(cleanPayload);
      setPhotos([]);
      setSavedAt(null);
      setAddedLoanCount(0);

      // `found` is already extracted (fullName, loanId, mobileNo, etc. — see
      // MasterClientFields on the server) so we read those fields directly
      // instead of re-matching against literal header strings. A few extra
      // columns (distance, PD-done-by, occupation, relation…) aren't part
      // of that extraction, so those still fall back to a raw-header lookup
      // against `found.raw` (the untouched CSV row) when present.
      const normKey = (k: string) => k.toLowerCase().replace(/[^a-z0-9]+/g, "");
      const raw = (found.raw ?? {}) as Record<string, unknown>;
      const rawMap: Record<string, unknown> = {};
      for (const k of Object.keys(raw)) rawMap[normKey(k)] = raw[k];
      const rawGet = (...keys: string[]): string => {
        for (const k of keys) {
          const v = rawMap[normKey(k)];
          if (v != null && String(v).trim() !== "") return String(v).trim();
        }
        return "";
      };
      const isoDob = toIsoDate(found.dateOfBirth);
      const computedAge =
        isoDob && /^\d{4}-\d{2}-\d{2}$/.test(isoDob)
          ? String(new Date().getFullYear() - new Date(isoDob).getFullYear())
          : "";
      const caIsoDob = toIsoDate(found.coApplicantDob);
      const caComputedAge =
        caIsoDob && /^\d{4}-\d{2}-\d{2}$/.test(caIsoDob)
          ? String(new Date().getFullYear() - new Date(caIsoDob).getFullYear())
          : "";
      const mobileVal = found.mobileNo || "";
      const computedMfiId = found.mfiClientId || "";
      setPayload((p) => ({
        ...p,
        // Identifiers
        ilClientId: computedMfiId,
        clientType: computedMfiId ? "Existing Client" : p.clientType,
        loanId: found.loanId || "",
        // Applicant fields (master columns)
        name: found.fullName || "",
        fatherName: found.fatherHusbandName || p.fatherName,
        dob: isoDob || p.dob,
        age: computedAge || p.age,
        gender: found.gender || p.gender,
        marital: found.maritalStatus || p.marital,
        mobile: mobileVal || p.mobile,
        contactNos: mobileVal,
        address: found.currentAddress || "",
        permAddress: found.permanentAddress || "",
        state: found.state || "",
        branch: found.branchName || p.branch,
        // Legacy fields (not part of the master report; only present if the
        // raw upload happened to include them under one of these headers)
        distanceFromBranch: rawGet("Distance") || p.distanceFromBranch,
        pdDoneBy: rawGet("PD Done By") || p.pdDoneBy,
        empId: rawGet("Emp. ID", "Emp ID", "Employee ID") || p.empId,
        designation: rawGet("Designation") || p.designation,
        occupation: rawGet("Occupation") || p.occupation,
        // Applicant KYC
        applicantUID: found.uid || p.applicantUID,
        applicantVID: found.vid || p.applicantVID,
        applicantPAN: found.panCard || p.applicantPAN,
        // Co-applicant fields
        caName: found.coApplicantName || "",
        caDob: caIsoDob || p.caDob,
        caAge: caComputedAge || p.caAge,
        caGender: found.coApplicantGender || p.caGender,
        caMobile: found.coApplicantMobile || p.caMobile,
        caRelation: rawGet("Relation") || p.caRelation,
        caOccupation: rawGet("Occupation_1", "Co-applicant Occupation") || p.caOccupation,
        caUID: found.coApplicantUid || p.caUID,
        caVID: found.coApplicantVid || p.caVID,
        caPAN: found.coApplicantPanCard || p.caPAN,
      }));
      // Pull other loans for this client and pre-fill rows. The table always
      // shows at least 10 rows — any remaining rows beyond the records found
      // are left blank/editable (e.g. 3 records found → 7 empty rows shown)
      // — the user can always add more via the "Add Row" button.
      try {
        const loans = await apiGet<Array<Record<string, unknown>>>(
          `/pd/other-loans?clientId=${encodeURIComponent(payload.clientId.trim())}`,
        );
        if (loans.length > 0) {
          const emptyLoanRow = (): PdPayload["otherLoans"][number] => ({
            bank: "",
            accountStatus: "",
            loanAmount: "",
            outstanding: "",
            emi: "",
            tenureLeft: "",
            loanCategory: "",
            gender: "",
            ownershipType: "",
          });
          const next = loans.map((l): PdPayload["otherLoans"][number] => {
            const lmap: Record<string, unknown> = {};
            for (const k of Object.keys(l)) lmap[normKey(k)] = l[k];
            const lget = (...keys: string[]): string => {
              for (const k of keys) {
                const v = lmap[normKey(k)];
                if (v != null && String(v).trim() !== "") return String(v).trim();
              }
              return "";
            };
            return {
              bank: lget("Bank / MFI / NBFC"),
              accountStatus: lget("Account Status"),
              loanAmount: lget("Loan Amount"),
              outstanding: lget("Outstanding"),
              emi: lget("EMI"),
              tenureLeft: lget("Tenure Left"),
              loanCategory: lget("Loan Category"),
              gender: lget("Male/Female"),
              ownershipType: lget("Ownershiptype"),
            };
          });
          while (next.length < 10) next.push(emptyLoanRow());
          setPayload((p) => ({ ...p, otherLoans: next }));
          setAddedLoanCount(0);
        }
      } catch {
        // ignore
      }
      setSearchMsg({
        kind: "ok",
        text: `✅ Found: ${found.fullName || target}${computedMfiId ? " · MFI Loan ID: " + computedMfiId : " · MFI Loan ID not found"}`,
      });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Lookup failed";
      setSearchMsg({ kind: "err", text: msg });
    } finally {
      setSearchBusy(false);
    }
  }

  // -- Submit --
  const submitMut = useMutation({
    mutationFn: (body: { payload: PdPayload; photos: PhotoEntry[] }) =>
      apiPost<{ ok: boolean }>("/pd/applications", body),
    onSuccess: () => {
      showToast("✅ Application submitted", "ok");
      setPayload({
        ...emptyPayload,
        emp_name: session.name,
        emp_code: session.uid,
        emp_branch: session.branch,
        emp_date: new Date().toISOString().slice(0, 10),
      });
      setPhotos([]);
      setSelectedApplication(null);
      setSection("clientSearch");
      qc.invalidateQueries({ queryKey: ["pd", "draft"] });
    },
    onError: (e: Error) => showToast(e.message, "err"),
  });

  const elig = useMemo(() => calcEligibility(payload), [payload]);
  // Auto-force decision to "Fail" when FOIR is Not Eligible
  useEffect(() => {
    if (!loaded) return;
    if (!isLocked && elig.decision === "Not Eligible") {
      setPayload((p) => ({ ...p, decision: "Fail" }));
    }
  }, [elig.decision, loaded, isLocked]);

  if (!loaded) {
    return (
      <PdLayout session={session}>
        <div className="p-6 text-sm text-slate-500">Loading…</div>
      </PdLayout>
    );
  }

  async function handleSubmit() {
    if (isLocked) {
      showToast("This application is locked until an admin returns it.", "err");
      return;
    }
    if (!payload.clientId) {
      showToast("Client ID is required", "err");
      return;
    }
    if (!payload.decision) {
      showToast("Please set Pass/Fail in Case Study", "err");
      return;
    }
    let lat = "", lng = "";
    try {
      const pos = await new Promise<GeolocationPosition>((res, rej) =>
        navigator.geolocation.getCurrentPosition(res, rej, { timeout: 6000 })
      );
      lat = String(pos.coords.latitude);
      lng = String(pos.coords.longitude);
    } catch { /* location unavailable — proceed without */ }
    submitMut.mutate({ payload: { ...payload, submitLat: lat, submitLng: lng }, photos });
  }

  async function handleResubmit(appId: string) {
    if (resubmittingId) return; // prevent double-click / re-entry
    setResubmittingId(appId);
    try {
      await apiPost(`/pd/applications/${appId}/reopen`, {});
      // Refetch the freshly-loaded draft and force re-init.
      await qc.invalidateQueries({ queryKey: ["pd", "draft"] });
      setLoaded(false);
      setMode("form");
      setSection("clientSearch");
      showToast("✅ Application loaded for editing — submit again when ready.", "ok");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to reopen", "err");
    } finally {
      setResubmittingId(null);
    }
  }

  return (
    <PdLayout
      session={session}
      sidebar={
        <>
          <PdSidebarLabel>View</PdSidebarLabel>
          <PdSidebarItem
            active={mode === "form"}
            onClick={() => setMode("form")}
            icon="📝"
            label="PD Form"
          />
          <PdSidebarItem
            active={mode === "branch"}
            onClick={() => setMode("branch")}
            icon="📋"
            label="My Branch Clients"
          />
          {mode === "form" && (
            <>
              <PdSidebarLabel>Application</PdSidebarLabel>
              {PD_SECTIONS.map((s) => (
                <PdSidebarItem
                  key={s.id}
                  active={section === s.id}
                  onClick={() => setSection(s.id)}
                  icon={s.icon}
                  label={s.label}
                />
              ))}
            </>
          )}
        </>
      }
    >
      {mode === "branch" && (
        <BranchClientsView
          session={session}
          onResubmit={handleResubmit}
          resubmittingId={resubmittingId}
        />
      )}

      {mode === "form" && (
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-extrabold text-slate-800">
              {PD_SECTIONS.find((s) => s.id === section)?.icon}{" "}
              {PD_SECTIONS.find((s) => s.id === section)?.label}
            </h1>
            <p className="text-xs text-slate-500">
              Step {PD_SECTIONS.findIndex((s) => s.id === section) + 1} of {PD_SECTIONS.length}
            </p>
          </div>
          <div className="text-[11px] text-slate-500 text-right">
            {saveMut.isPending ? (
              <span className="text-amber-600 font-bold">💾 Saving…</span>
            ) : savedAt ? (
              <span className="text-emerald-700 font-bold">
                ✅ Auto-saved {new Date(savedAt).toLocaleTimeString()}
              </span>
            ) : (
              <span className="text-slate-400">Not saved yet</span>
            )}
          </div>
        </div>

        {section === "clientSearch" && (
          <Card title="🔖 Client Decision" badge="Pass / Fail">
            {/* Search row */}
            <div className="flex gap-2 items-end mb-3 flex-wrap">
              <div className="flex-1 min-w-[200px]">
                <Label>IL Client ID *</Label>
                <input
                  value={payload.clientId}
                  onChange={(e) => update("clientId", e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && doSearch()}
                  placeholder="Enter Client ID — will auto-fill"
                  className="w-full border-2 border-blue-300 rounded-lg px-3 py-2.5 text-sm font-bold"
                />
              </div>
              <button
                onClick={doSearch}
                disabled={searchBusy}
                className="px-4 py-2.5 bg-[#1a3c5e] text-white text-sm font-bold rounded-lg disabled:opacity-60"
              >
                {searchBusy ? "Searching…" : "🔍 Search"}
              </button>
            </div>

            {searchMsg && (
              <div
                className={`text-xs px-3 py-2 rounded-lg border mb-3 ${
                  searchMsg.kind === "err"
                    ? "bg-rose-50 border-rose-200 text-rose-700"
                    : "bg-emerald-50 border-emerald-200 text-emerald-700"
                }`}
              >
                {searchMsg.text}
              </div>
            )}

            {/* Search result preview — shown after successful search */}
            {searchMsg?.kind === "ok" && (
              <div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-xl">
                <div className="text-[11px] font-bold uppercase text-blue-700 mb-2">Search Result</div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                  {[
                    { label: "Applicant Name", value: payload.name },
                    { label: "Co-Applicant Name", value: payload.caName },
                    { label: "IL Application ID", value: payload.loanId },
                    { label: "MFI Loan ID", value: payload.ilClientId },
                  ].map(({ label, value }) => (
                    <div key={label} className="bg-white rounded-lg px-2 py-1.5 border border-blue-100">
                      <div className="text-[9px] font-bold uppercase text-slate-500">{label}</div>
                      <div className="text-xs font-bold text-slate-800 truncate">{value || "—"}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Client Type — locked if MFI Loan ID found */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
              <div>
                <Label>Client Type</Label>
                {payload.ilClientId ? (
                  <input
                    value="Existing Client"
                    readOnly
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm bg-blue-50 font-bold text-blue-800"
                  />
                ) : (
                  <select
                    value={payload.clientType}
                    onChange={(e) => update("clientType", e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  >
                    <option value="">-- Select Type --</option>
                    <option>Existing Client</option>
                    <option>Open Market</option>
                  </select>
                )}
              </div>
              <div>
                <Label>Branch *</Label>
                <input
                  value={payload.branch}
                  onChange={(e) => update("branch", e.target.value)}
                  placeholder="Branch name"
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="mt-2 text-xs bg-blue-50 border border-blue-200 text-blue-800 rounded-lg px-3 py-2">
              💡 If an MFI Loan ID is found, Client Type auto-sets. Enter the Pass/Fail decision in the Case Study tab.
            </div>
          </Card>
        )}

        {section === "applicant" && (
          <Card title="👤 Applicant Details" badge="Auto-Fill from Master">
            <p className="text-xs text-slate-500 mb-3">
              Master file columns auto-fill here — KYC numbers will also auto-fill if present in the master file.
            </p>
            <Grid>
              <ReadField label="Client ID (IL)" value={payload.clientId} />
              <ReadField label="Loan ID (IL)" value={payload.loanId} />
              <Field label="MFI Loan ID" value={payload.ilClientId} onChange={(v) => update("ilClientId", v)} />
              <ReadField label="Full Name" value={payload.name} />
              <ReadField label="Father / Husband Name" value={payload.fatherName} />
              <ReadField label="Date of Birth" value={payload.dob} />
              <ReadField label="Gender" value={payload.gender} />
              <ReadField label="Marital Status" value={payload.marital} />
              <ReadField label="Mobile No." value={payload.mobile || payload.contactNos} />
              <ReadField label="Current Address" value={payload.address} />
              <ReadField label="Permanent Address" value={payload.permAddress} />
              <ReadField label="State" value={payload.state} />
              <Field label="Applicant UID (Aadhar)" value={payload.applicantUID} onChange={(v) => update("applicantUID", v)} />
              <Field label="Applicant VID" value={payload.applicantVID} onChange={(v) => update("applicantVID", v)} />
              <Field label="Applicant PAN Card" value={payload.applicantPAN} onChange={(v) => update("applicantPAN", v)} />
            </Grid>
            <div className="mt-5 pt-4 border-t border-slate-200">
              <div className="text-[11px] font-bold uppercase text-slate-500 mb-2">
                Additional Details (User Input)
              </div>
              <Grid>
                <Field label="Age" type="number" value={payload.age} onChange={(v) => update("age", v)} />
                <Field label="Alternate Mobile" value={payload.altMobile} onChange={(v) => update("altMobile", v)} />
                <Field label="Occupation" value={payload.occupation} onChange={(v) => update("occupation", v)} />
                <Field label="Distance from Branch (km)" type="number" value={payload.distanceFromBranch} onChange={(v) => update("distanceFromBranch", v)} />
                <Select
                  label="Residence Stability"
                  value={payload.residenceStability}
                  onChange={(v) => update("residenceStability", v)}
                  options={["", "Less than 1 year", "1–3 years", "3–5 years", "5–10 years", "More than 10 years"]}
                />
              </Grid>
            </div>
          </Card>
        )}

        {section === "coapplicant" && (
          <Card title="👥 Co-Applicant Details" badge="Auto-Fill from Master">
            <p className="text-xs text-slate-500 mb-3">
              Master file columns auto-fill here — KYC numbers will also auto-fill if present in the master file.
            </p>
            <Grid>
              <ReadField label="Co-Applicant Name" value={payload.caName} />
              <ReadField label="Date of Birth" value={payload.caDob} />
              <ReadField label="Gender" value={payload.caGender} />
              <ReadField label="Mobile No." value={payload.caMobile} />
              <Field label="Co-Applicant UID (Aadhar)" value={payload.caUID} onChange={(v) => update("caUID", v)} />
              <Field label="Co-Applicant VID" value={payload.caVID} onChange={(v) => update("caVID", v)} />
              <Field label="Co-Applicant PAN Card" value={payload.caPAN} onChange={(v) => update("caPAN", v)} />
            </Grid>
            <div className="mt-5 pt-4 border-t border-slate-200">
              <div className="text-[11px] font-bold uppercase text-slate-500 mb-2">
                Additional (User Input)
              </div>
              <Grid>
                <Select
                  label="Relation"
                  value={payload.caRelation}
                  onChange={(v) => update("caRelation", v)}
                  options={["Spouse", "Husband", "Wife", "Son", "Daughter", "Father", "Mother", "Brother", "Sister", "Other"]}
                />
                <Field label="Age" type="number" value={payload.caAge} onChange={(v) => update("caAge", v)} />
                <Field label="Occupation" value={payload.caOccupation} onChange={(v) => update("caOccupation", v)} />
              </Grid>
            </div>
          </Card>
        )}

        {section === "family" && (
          <Card title="🏠 Family Details" badge="10 Members">
            <div className="overflow-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-slate-50 text-xs uppercase text-slate-500">
                    <th className="text-left px-2 py-2 w-10">#</th>
                    <th className="text-left px-2 py-2">Name</th>
                    <th className="text-left px-2 py-2">Relation</th>
                    <th className="text-left px-2 py-2 w-20">Age</th>
                    <th className="text-left px-2 py-2 w-28">Gender</th>
                    <th className="text-left px-2 py-2">Occupation</th>
                  </tr>
                </thead>
                <tbody>
                  {payload.family.map((row, i) => (
                    <tr key={i} className="border-t border-slate-100">
                      <td className="px-2 py-1 text-xs text-slate-500">{i + 1}</td>
                      <td className="px-1 py-1">
                        <input value={row.name} onChange={(e) => updateFamily(i, "name", e.target.value)} className="w-full border border-slate-200 rounded px-2 py-1 text-sm" />
                      </td>
                      <td className="px-1 py-1">
                        <select
                          value={row.relation}
                          onChange={(e) => updateFamily(i, "relation", e.target.value)}
                          className="w-full border border-slate-200 rounded px-2 py-1 text-sm bg-white"
                        >
                          <option value=""></option>
                          <option>Self</option>
                          <option>Spouse</option>
                          <option>Husband</option>
                          <option>Wife</option>
                          <option>Father</option>
                          <option>Mother</option>
                          <option>Son</option>
                          <option>Daughter</option>
                          <option>Brother</option>
                          <option>Sister</option>
                          <option>Father-in-law</option>
                          <option>Mother-in-law</option>
                          <option>Brother-in-law</option>
                          <option>Sister-in-law</option>
                          <option>Grandfather</option>
                          <option>Grandmother</option>
                          <option>Grandson</option>
                          <option>Granddaughter</option>
                          <option>Other</option>
                        </select>
                      </td>
                      <td className="px-1 py-1">
                        <input type="number" value={row.age} onChange={(e) => updateFamily(i, "age", e.target.value)} className="w-full border border-slate-200 rounded px-2 py-1 text-sm" />
                      </td>
                      <td className="px-1 py-1">
                        <select value={row.gender} onChange={(e) => updateFamily(i, "gender", e.target.value)} className="w-full border border-slate-200 rounded px-2 py-1 text-sm">
                          <option value=""></option>
                          <option>Male</option>
                          <option>Female</option>
                          <option>Other</option>
                        </select>
                      </td>
                      <td className="px-1 py-1">
                        <input value={row.occupation} onChange={(e) => updateFamily(i, "occupation", e.target.value)} className="w-full border border-slate-200 rounded px-2 py-1 text-sm" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {section === "bank" && (
          <Card title="🏦 Bank Account Details">
            <BankCard idx={1} primary payload={payload} onChange={update} />
            <div className="h-4" />
            <BankCard idx={2} payload={payload} onChange={update} />
          </Card>
        )}

        {section === "otherloans" && (
          <Card title="📑 Other Loan Details" badge={`${payload.otherLoans.length} Row${payload.otherLoans.length === 1 ? "" : "s"}`}>
            <p className="text-xs text-slate-500 mb-3">Fill in all existing loans from Bank / MFI / NBFC. EMI will auto-total. Rows are sorted Male → Female.</p>
            <div className="overflow-auto">
              <table className="text-xs" style={{ minWidth: "1240px" }}>
                <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="px-2 py-2 w-8">#</th>
                    <th className="px-2 py-2 text-left" style={{ minWidth: "220px" }}>Bank / MFI / NBFC</th>
                    <th className="px-2 py-2 text-left" style={{ minWidth: "120px" }}>Account Status</th>
                    <th className="px-2 py-2 text-right" style={{ minWidth: "90px" }}>Loan Amount</th>
                    <th className="px-2 py-2 text-right" style={{ minWidth: "90px" }}>Outstanding</th>
                    <th className="px-2 py-2 text-right" style={{ minWidth: "80px" }}>EMI/month</th>
                    <th className="px-2 py-2 text-right" style={{ minWidth: "70px" }}>Tenure Left</th>
                    <th className="px-2 py-2 text-left" style={{ minWidth: "150px" }}>Loan Category</th>
                    <th className="px-2 py-2 text-left" style={{ minWidth: "100px" }}>Male/Female</th>
                    <th className="px-2 py-2 text-left" style={{ minWidth: "120px" }}>Ownership Type</th>
                    <th className="px-2 py-2 w-8"></th>
                  </tr>
                </thead>
                <tbody>
                  {[...payload.otherLoans.map((row, i) => ({ row, i }))]
                    .sort((a, b) => {
                      const rank = (g: string) => g === "Male" ? 0 : g === "Female" ? 1 : 2;
                      return rank(a.row.gender) - rank(b.row.gender);
                    })
                    .map(({ row, i }) => (
                    <tr key={i} className={`border-t border-slate-100 ${row.gender === "Female" ? "bg-pink-50/30" : row.gender === "Male" ? "bg-sky-50/30" : ""}`}>
                      <td className="px-2 py-1 text-slate-500">{i + 1}</td>
                      <td className="px-1 py-1"><input title={row.bank} value={row.bank} onChange={(e) => updateLoan(i, "bank", e.target.value)} className="w-full border border-slate-200 rounded px-2 py-1 text-xs" /></td>
                      <td className="px-1 py-1"><input title={row.accountStatus} value={row.accountStatus} onChange={(e) => updateLoan(i, "accountStatus", e.target.value)} className="w-full border border-slate-200 rounded px-2 py-1 text-xs" /></td>
                      <td className="px-1 py-1"><input type="number" value={row.loanAmount} onChange={(e) => updateLoan(i, "loanAmount", e.target.value)} className="w-full border border-slate-200 rounded px-2 py-1 text-xs text-right" /></td>
                      <td className="px-1 py-1"><input type="number" value={row.outstanding} onChange={(e) => updateLoan(i, "outstanding", e.target.value)} className="w-full border border-slate-200 rounded px-2 py-1 text-xs text-right" /></td>
                      <td className="px-1 py-1"><input type="number" value={row.emi} onChange={(e) => updateLoan(i, "emi", e.target.value)} className="w-full border border-slate-200 rounded px-2 py-1 text-xs text-right" /></td>
                      <td className="px-1 py-1"><input value={row.tenureLeft} onChange={(e) => updateLoan(i, "tenureLeft", e.target.value)} className="w-full border border-slate-200 rounded px-2 py-1 text-xs text-right" /></td>
                      <td className="px-1 py-1"><input title={row.loanCategory} value={row.loanCategory} onChange={(e) => updateLoan(i, "loanCategory", e.target.value)} className="w-full border border-slate-200 rounded px-2 py-1 text-xs" /></td>
                      <td className="px-1 py-1">
                        <select
                          value={row.gender}
                          onChange={(e) => updateLoan(i, "gender", e.target.value)}
                          className="w-full border border-slate-200 rounded px-2 py-1 text-xs bg-white"
                        >
                          <option value=""></option>
                          <option value="Male">Male</option>
                          <option value="Female">Female</option>
                        </select>
                      </td>
                      <td className="px-1 py-1"><input value={row.ownershipType} onChange={(e) => updateLoan(i, "ownershipType", e.target.value)} className="w-full border border-slate-200 rounded px-2 py-1 text-xs" placeholder="Type" /></td>
                      <td className="px-1 py-1 text-center">
                        {isLoanRowRemovable(i) && (
                          <button
                            type="button"
                            title="Remove row"
                            onClick={() => removeLoanRow(i)}
                            className="text-slate-400 hover:text-rose-600 font-bold"
                          >
                            ✕
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-amber-50 font-bold text-sm">
                    <td colSpan={3} className="text-right px-2 py-2 text-slate-600">TOTAL</td>
                    <td className="px-2 py-2 text-right text-[#1a3c5e]">
                      {inr(payload.otherLoans.reduce((a, r) => a + (Number(r.loanAmount) || 0), 0))}
                    </td>
                    <td className="px-2 py-2 text-right text-[#1a3c5e]">
                      {inr(payload.otherLoans.reduce((a, r) => a + (Number(r.outstanding) || 0), 0))}
                    </td>
                    <td className="px-2 py-2 text-right text-rose-700">
                      {inr(elig.emiObligation)}
                    </td>
                    <td colSpan={4}></td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={addLoanRow}
                className="px-3 py-1.5 text-xs font-bold border border-slate-300 hover:border-[#1a3c5e] rounded-lg"
              >
                ➕ Add Row
              </button>
              <div className="inline-flex gap-3 items-center bg-rose-50 rounded-lg px-4 py-2">
                <span className="text-xs text-slate-600">Total Monthly EMI Obligation:</span>
                <span className="text-lg font-extrabold text-rose-700">{inr(elig.emiObligation)}</span>
              </div>
            </div>
          </Card>
        )}

        {section === "eligibility" && (
          <>
            <Card title="💰 Income Details">
              <div className="grid md:grid-cols-2 gap-4">
                <ColorBox color="green" title="🏪 Business Income">
                  <Field small label="Monthly Turnover (₹)" type="number" value={payload.ei_turnover} onChange={(v) => update("ei_turnover", v)} />
                  <Field small label="Gross Margin (%)" type="number" value={payload.ei_margin} onChange={(v) => update("ei_margin", v)} />
                  <Field small label="Monthly Business Expense (₹)" type="number" value={payload.ei_bizexp} onChange={(v) => update("ei_bizexp", v)} />
                  <SubTotal label="Net Business Income" value={inr(elig.bizNet)} />
                </ColorBox>
                <ColorBox color="green" title="🐄 Cattle / Milk Income">
                  <div className="grid grid-cols-2 gap-2">
                    <Field small label="Cows" type="number" value={payload.ei_cows} onChange={(v) => update("ei_cows", v)} />
                    <Field small label="Buffaloes" type="number" value={payload.ei_buffalo} onChange={(v) => update("ei_buffalo", v)} />
                    <Field small label="Cow Milk/day (Ltr)" type="number" value={payload.ei_cow_milk} onChange={(v) => update("ei_cow_milk", v)} />
                    <Field small label="Buffalo Milk/day (Ltr)" type="number" value={payload.ei_buf_milk} onChange={(v) => update("ei_buf_milk", v)} />
                    <Field small label="Cow Rate/Ltr (₹)" type="number" value={payload.ei_cow_rate} onChange={(v) => update("ei_cow_rate", v)} />
                    <Field small label="Buffalo Rate/Ltr (₹)" type="number" value={payload.ei_buf_rate} onChange={(v) => update("ei_buf_rate", v)} />
                  </div>
                  <Field small label="Feed Cost/month (₹)" type="number" value={payload.ei_feedcost} onChange={(v) => update("ei_feedcost", v)} />
                  <SubTotal label="Net Milk Income" value={inr(elig.milkNet)} />
                </ColorBox>
                <ColorBox color="yellow" title="🌾 Agriculture Income">
                  <Field small label="Total Land (In Vigha)" type="number" value={payload.ei_total_land} onChange={(v) => update("ei_total_land", v)} />
                  <div className="mt-2 space-y-2">
                    {([1, 2, 3] as const).map((s) => {
                      const cropKey = `ei_s${s}_crop` as keyof typeof payload;
                      const pvKey = `ei_s${s}_per_vigha` as keyof typeof payload;
                      const sTot = s === 1 ? elig.s1Total : s === 2 ? elig.s2Total : elig.s3Total;
                      return (
                        <div key={s} className="border border-amber-200 rounded-lg p-2 bg-white/60">
                          <div className="text-[10px] font-bold uppercase text-amber-700 mb-1">Season {s}</div>
                          <div className="grid grid-cols-1 gap-1">
                            <Field small label={`Season ${s} — Crop`} value={payload[cropKey] as string} onChange={(v) => update(cropKey, v)} />
                            <Field small label="Per Vigha Income (₹)" type="number" value={payload[pvKey] as string} onChange={(v) => update(pvKey, v)} />
                            <div className="flex justify-between items-center bg-amber-50 rounded px-2 py-1">
                              <span className="text-[10px] text-slate-600">Season {s} Total Income</span>
                              <span className="text-xs font-extrabold text-amber-700">{inr(sTot)}</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-2 space-y-1">
                    <div className="flex justify-between items-center bg-amber-100 rounded px-2 py-1">
                      <span className="text-[10px] font-bold text-slate-700">Total Agriculture Income / Year</span>
                      <span className="text-xs font-extrabold text-amber-800">{inr(elig.totalAgriYear)}</span>
                    </div>
                    <div className="flex justify-between items-center bg-emerald-50 border border-emerald-200 rounded px-2 py-1">
                      <span className="text-[10px] font-bold text-slate-700">Monthly Agriculture Income (÷12)</span>
                      <span className="text-xs font-extrabold text-emerald-700">{inr(elig.agriMonthly)}</span>
                    </div>
                  </div>
                  {/* Manual override — only if no season data entered */}
                  {elig.totalAgriYear === 0 && (
                    <div className="mt-2">
                      <Field small label="Manual Monthly Agri Income (₹)" type="number" value={payload.ei_agri_monthly} onChange={(v) => update("ei_agri_monthly", v)} />
                    </div>
                  )}
                  <SubTotal label="Monthly Agri Income (used in FOIR)" value={inr(elig.agriNet)} />
                </ColorBox>
                <ColorBox color="blue" title="👤 Other Person Income">
                  <Field small label="Person Name / Relation" value={payload.ei_other_name} onChange={(v) => update("ei_other_name", v)} />
                  <Field small label="Monthly Income (₹)" type="number" value={payload.ei_other_income} onChange={(v) => update("ei_other_income", v)} />
                  <Field small label="Monthly Household Expense (₹)" type="number" value={payload.ei_hh_exp} onChange={(v) => update("ei_hh_exp", v)} />
                </ColorBox>
              </div>
            </Card>

            <Card title="📋 Applied Loan Details">
              <Grid>
                <div>
                  <Label>Applied Loan Amount (₹) * — Max ₹3,00,000</Label>
                  <input
                    type="number"
                    value={payload.ei_applied}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === "" || Number(v) <= 300000) update("ei_applied", v);
                    }}
                    max={300000}
                    placeholder="Max 3,00,000"
                    className={`w-full border rounded-lg px-3 py-2 text-sm bg-white ${Number(payload.ei_applied) > 300000 ? "border-rose-400 bg-rose-50" : "border-slate-300"}`}
                  />
                  {Number(payload.ei_applied) > 300000 && (
                    <p className="text-[10px] text-rose-600 mt-0.5">Maximum allowed: ₹3,00,000</p>
                  )}
                </div>
                <div>
                  <Label>Tenure (Months) — 12 to 36</Label>
                  <input
                    type="number"
                    value={payload.ei_tenure}
                    onChange={(e) => {
                      const v = e.target.value;
                      update("ei_tenure", v);
                    }}
                    min={12}
                    max={36}
                    placeholder="12 – 36"
                    className={`w-full border rounded-lg px-3 py-2 text-sm bg-white ${payload.ei_tenure !== "" && (Number(payload.ei_tenure) < 12 || Number(payload.ei_tenure) > 36) ? "border-rose-400 bg-rose-50" : "border-slate-300"}`}
                  />
                  {payload.ei_tenure !== "" && (Number(payload.ei_tenure) < 12 || Number(payload.ei_tenure) > 36) && (
                    <p className="text-[10px] text-rose-600 mt-0.5">Allowed range: 12 – 36 months</p>
                  )}
                </div>
                <Field label="Interest Rate (% p.a.)" type="number" value={payload.ei_roi} onChange={(v) => update("ei_roi", v)} />
              </Grid>
            </Card>

            <LiveEligibilityResult elig={elig} />
            <div className={`text-center font-extrabold text-lg p-4 rounded-lg ${
              elig.decision === "Eligible"
                ? "bg-emerald-100 text-emerald-800"
                : elig.decision === "Borderline"
                ? "bg-amber-100 text-amber-800"
                : elig.decision === "Not Eligible"
                ? "bg-rose-100 text-rose-800"
                : "bg-slate-100 text-slate-600"
            }`}>
              Decision: {elig.decision}
            </div>
          </>
        )}

        {section === "reference" && (
          <Card title="📞 Reference Check">
            <h4 className="font-bold text-sm text-slate-700 mb-2">Reference 1</h4>
            <Grid>
              <Field label="Name" value={payload.ref1Name} onChange={(v) => update("ref1Name", v)} />
              <Field label="Relation" value={payload.ref1Relation} onChange={(v) => update("ref1Relation", v)} />
              <Field label="Mobile" value={payload.ref1Mobile} onChange={(v) => update("ref1Mobile", v)} />
              <Field label="Address" value={payload.ref1Address} onChange={(v) => update("ref1Address", v)} />
              <Select label="Verified?" value={payload.ref1Verified} onChange={(v) => update("ref1Verified", v)} options={["", "Yes", "No"]} />
            </Grid>
            <h4 className="font-bold text-sm text-slate-700 mt-5 mb-2">Reference 2</h4>
            <Grid>
              <Field label="Name" value={payload.ref2Name} onChange={(v) => update("ref2Name", v)} />
              <Field label="Relation" value={payload.ref2Relation} onChange={(v) => update("ref2Relation", v)} />
              <Field label="Mobile" value={payload.ref2Mobile} onChange={(v) => update("ref2Mobile", v)} />
              <Field label="Address" value={payload.ref2Address} onChange={(v) => update("ref2Address", v)} />
              <Select label="Verified?" value={payload.ref2Verified} onChange={(v) => update("ref2Verified", v)} options={["", "Yes", "No"]} />
            </Grid>
          </Card>
        )}

        {section === "casestudy" && (
          <Card title="📝 Case Study & Decision" badge="Pass / Fail">
            <Label>Case Study (notes, observations, repayment behavior)</Label>
            <textarea
              value={payload.caseStudy}
              onChange={(e) => update("caseStudy", e.target.value)}
              rows={8}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
              placeholder="Detailed write-up of client business, family, repayment intent, observations..."
            />
            <div className="grid md:grid-cols-2 gap-3 mt-4">
              <div>
                <Label>Final Decision</Label>
                {elig.decision === "Not Eligible" ? (
                  <div>
                    <input
                      value="❌ Fail"
                      readOnly
                      className="w-full border-2 border-rose-300 rounded-lg px-3 py-2 text-sm font-bold bg-rose-50 text-rose-700 cursor-not-allowed"
                    />
                    <p className="text-[10px] text-rose-600 mt-1">⚠️ FOIR limit exceeded — decision automatically set to Fail. Change the income details to unlock.</p>
                  </div>
                ) : (
                  <select
                    value={payload.decision}
                    onChange={(e) => update("decision", e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-bold"
                  >
                    <option value="">-- Select --</option>
                    <option value="Pass">✅ Pass</option>
                    <option value="Fail">❌ Fail</option>
                  </select>
                )}
              </div>
              <Field label="Decision Remark" value={payload.decisionRemark} onChange={(v) => update("decisionRemark", v)} />
            </div>
          </Card>
        )}

        {section === "photos" && (
          <Card title="📷 Photo Upload" badge="5 Photos">
             <PhotosSection
               photos={photos}
               setPhotos={isLocked ? () => {} : setPhotos}
             />
          </Card>
        )}

        {section === "empdetails" && (
          <Card title="🪪 Submitted By — Employee Details" badge="Auto-Fill from Login">
            <p className="text-xs text-slate-500 mb-3">
              Auto-filled from login — Name / Code / Branch are read-only.
            </p>
            <Grid>
              <ReadField label="Employee Name" value={payload.emp_name} />
              <ReadField label="Employee Code" value={payload.emp_code} />
              <ReadField label="Branch" value={payload.emp_branch} />
              <Field label="Designation" value={payload.emp_designation} onChange={(v) => update("emp_designation", v)} />
              <Field label="Submission Date" type="date" value={payload.emp_date} onChange={(v) => update("emp_date", v)} />
            </Grid>
          </Card>
        )}

        {section === "submit" && (
          <Card title="🚀 Submit Application">
            <div className="text-center py-6 space-y-4">
              <div className="text-5xl">🚀</div>
              <h3 className="text-lg font-extrabold text-slate-800">Ready to Submit</h3>
              <p className="text-sm text-slate-500">
                The application for client <strong>{payload.clientId || "—"}</strong> ({payload.name || "no name"}) will be submitted.
              </p>
              <div className={`inline-block px-4 py-2 rounded-lg font-bold ${
                payload.decision === "Pass" ? "bg-emerald-100 text-emerald-800"
                  : payload.decision === "Fail" ? "bg-rose-100 text-rose-800"
                  : "bg-amber-100 text-amber-800"
              }`}>
                Decision: {payload.decision || "Not set"}
              </div>
              <div>
                <button
                  onClick={handleSubmit}
                  disabled={submitMut.isPending}
                  className="px-6 py-3 bg-[#1a3c5e] hover:bg-[#15324f] text-white text-sm font-bold rounded-lg disabled:opacity-60"
                >
                  {submitMut.isPending ? "Submitting…" : "✅ Submit Application"}
                </button>
                <p className="text-[11px] text-slate-400 mt-2">📍 Location will be captured automatically on submit</p>
              </div>
            </div>
          </Card>
        )}

        <div className="flex justify-between pt-4">
          <button
            onClick={() => {
              const idx = PD_SECTIONS.findIndex((s) => s.id === section);
              if (idx > 0) setSection(PD_SECTIONS[idx - 1]!.id);
            }}
            disabled={PD_SECTIONS[0]!.id === section}
            className="px-4 py-2 text-sm font-bold border border-slate-300 rounded-lg disabled:opacity-40"
          >
            ← Prev
          </button>
          <button
            onClick={() => {
              const idx = PD_SECTIONS.findIndex((s) => s.id === section);
              if (idx < PD_SECTIONS.length - 1) setSection(PD_SECTIONS[idx + 1]!.id);
            }}
            disabled={PD_SECTIONS[PD_SECTIONS.length - 1]!.id === section}
            className="px-4 py-2 text-sm font-bold bg-[#1a3c5e] text-white rounded-lg disabled:opacity-40"
          >
            Next →
          </button>
        </div>
      </div>
      )}
    </PdLayout>
  );

  function updateFamily(i: number, key: keyof PdPayload["family"][number], value: string) {
    if (isLocked) return;
    setPayload((p) => {
      const next = [...p.family];
      next[i] = { ...next[i]!, [key]: value };
      return { ...p, family: next };
    });
  }
  function updateLoan(i: number, key: keyof PdPayload["otherLoans"][number], value: string) {
    if (isLocked) return;
    setPayload((p) => {
      const next = [...p.otherLoans];
      next[i] = { ...next[i]!, [key]: value };
      return { ...p, otherLoans: next };
    });
  }
  function addLoanRow() {
    if (isLocked) return;
    setPayload((p) => ({
      ...p,
      otherLoans: [
        ...p.otherLoans,
        {
          bank: "",
          accountStatus: "",
          loanAmount: "",
          outstanding: "",
          emi: "",
          tenureLeft: "",
          loanCategory: "",
          gender: "",
          ownershipType: "",
        },
      ],
    }));
    setAddedLoanCount((c) => c + 1);
  }
  // Only rows appended via "Add Row" (the trailing `addedLoanCount` rows)
  // can be removed.
  function isLoanRowRemovable(i: number) {
    return i >= payload.otherLoans.length - addedLoanCount;
  }
  function removeLoanRow(i: number) {
    if (isLocked) return;
    if (!isLoanRowRemovable(i)) return;
    setPayload((p) => ({ ...p, otherLoans: p.otherLoans.filter((_, idx) => idx !== i) }));
    setAddedLoanCount((c) => Math.max(0, c - 1));
  }
}

/* ---------------- Helpers / sub-components ---------------- */

function Card({
  title,
  badge,
  border,
  children,
}: {
  title: string;
  badge?: string;
  border?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`bg-white rounded-2xl ${border ? "border-2 border-[#1a3c5e]" : "border border-slate-200"} p-5`}
    >
      <h3 className="text-base font-bold text-[#1a3c5e] mb-4 flex items-center gap-2">
        {title}
        {badge && (
          <span className="text-[10px] font-bold uppercase bg-amber-100 text-amber-700 px-2 py-0.5 rounded">
            {badge}
          </span>
        )}
      </h3>
      {children}
    </div>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">{children}</div>;
}

function Label({ children }: { children: React.ReactNode }) {
  return <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">{children}</label>;
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  small,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  small?: boolean;
}) {
  return (
    <div className={small ? "mb-2" : ""}>
      <Label>{label}</Label>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
      />
    </div>
  );
}

function ReadField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <Label>{label}</Label>
      <input value={value} readOnly className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm bg-blue-50" />
    </div>
  );
}

function Select({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: string[];
}) {
  return (
    <div>
      <Label>{label}</Label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {o || "-- Select --"}
          </option>
        ))}
      </select>
    </div>
  );
}

function BankCard({
  idx,
  primary,
  payload,
  onChange,
}: {
  idx: 1 | 2;
  primary?: boolean;
  payload: PdPayload;
  onChange: <K extends keyof PdPayload>(k: K, v: PdPayload[K]) => void;
}) {
  const k = (suffix: string) => (`bk${idx}${suffix}` as keyof PdPayload);
  return (
    <div className={`rounded-xl p-4 border-2 ${primary ? "border-blue-200 bg-blue-50/40" : "border-slate-200 bg-slate-50/40"}`}>
      <div className="flex items-center gap-2 mb-3">
        <span className={`w-6 h-6 rounded-full grid place-items-center text-xs font-bold text-white ${primary ? "bg-[#1a3c5e]" : "bg-slate-500"}`}>
          {idx}
        </span>
        <div className="font-bold text-[#1a3c5e]">Bank {idx}{idx === 2 ? <span className="text-xs text-slate-500 font-normal"> (optional)</span> : null}</div>
      </div>
      <Grid>
        <Field label="Bank Name" value={payload[k("Name")] as string} onChange={(v) => onChange(k("Name") as keyof PdPayload, v)} />
        <Field label="Account No." value={payload[k("AccNo")] as string} onChange={(v) => onChange(k("AccNo") as keyof PdPayload, v)} />
        <Select label="Account Type" value={payload[k("Type")] as string} onChange={(v) => onChange(k("Type") as keyof PdPayload, v)} options={["Saving", "Current", "OD", "CC"]} />
        <Field label="Account Holder Name" value={payload[k("Holder")] as string} onChange={(v) => onChange(k("Holder") as keyof PdPayload, v)} />
        <Field label="IFSC Code" value={payload[k("Ifsc")] as string} onChange={(v) => onChange(k("Ifsc") as keyof PdPayload, v)} />
        <Field label="ABB — Avg Bank Balance (₹)" type="number" value={payload[k("Abb")] as string} onChange={(v) => onChange(k("Abb") as keyof PdPayload, v)} />
      </Grid>
    </div>
  );
}

function ColorBox({
  color,
  title,
  children,
}: {
  color: "green" | "yellow" | "blue";
  title: string;
  children: React.ReactNode;
}) {
  const map = {
    green: "bg-emerald-50 border-emerald-300 text-emerald-800",
    yellow: "bg-amber-50 border-amber-300 text-amber-900",
    blue: "bg-sky-50 border-sky-300 text-sky-800",
  };
  return (
    <div className={`rounded-xl p-3 border-2 ${map[color]}`}>
      <div className="font-bold text-sm mb-2">{title}</div>
      {children}
    </div>
  );
}

function SubTotal({ label, value }: { label: string; value: string }) {
  return (
    <div className="mt-2 px-3 py-1.5 bg-white rounded flex justify-between items-center">
      <span className="text-[11px] text-slate-600">{label}</span>
      <span className="font-extrabold text-emerald-700 text-sm">{value}</span>
    </div>
  );
}

function MetricCard({
  color,
  label,
  value,
}: {
  color: "green" | "yellow" | "rose" | "blue" | "indigo";
  label: string;
  value: string;
}) {
  const map = {
    green: "bg-emerald-50 text-emerald-800",
    yellow: "bg-amber-50 text-amber-800",
    rose: "bg-rose-50 text-rose-800",
    blue: "bg-blue-50 text-blue-800",
    indigo: "bg-indigo-50 text-indigo-800",
  };
  return (
    <div className={`rounded-lg p-3 text-center ${map[color]}`}>
      <div className="text-[10px] uppercase font-bold tracking-wider opacity-80">{label}</div>
      <div className="text-base font-extrabold mt-1">{value}</div>
    </div>
  );
}

function toIsoDate(raw: string): string {
  if (!raw) return "";
  const s = raw.trim();
  if (!s) return "";
  // Already ISO
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  // Excel serial date number
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (n > 25568 && n < 60000) {
      // Excel epoch is 1899-12-30 (handles 1900 leap-year quirk)
      const ms = (n - 25569) * 86400 * 1000;
      const d = new Date(ms);
      if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    }
  }
  // dd/mm/yyyy or dd-mm-yyyy
  const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (m) {
    const dd = m[1]!.padStart(2, "0");
    const mm = m[2]!.padStart(2, "0");
    return `${m[3]}-${mm}-${dd}`;
  }
  const d = new Date(s);
  if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return "";
}

function LiveEligibilityResult({ elig }: { elig: import("./eligibility").EligResult }) {
  const hasInput = elig.totalIncome > 0 || elig.totalExpense > 0 || elig.applied > 0;
  return (
    <div className="bg-white rounded-2xl border-2 border-[#1a3c5e] p-5">
      <h3 className="text-base font-bold text-[#1a3c5e] mb-4 flex items-center gap-2">
        🧮 Live Eligibility Result
      </h3>
      {/* 4 colored summary cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <ElCard tone="green" label="BUSINESS" value={inr(elig.bizNet)} />
        <ElCard tone="green" label="MILK" value={inr(elig.milkNet)} />
        <ElCard tone="yellow" label="AGRICULTURE" value={inr(elig.agriNet)} />
        <ElCard tone="rose" label="EXPENSES" value={inr(elig.totalExpense)} />
      </div>

      {/* Step-by-step calculation table */}
      <div className="rounded-lg overflow-hidden border border-slate-200">
        <div className="bg-[#1a3c5e] text-white px-4 py-2.5 text-xs font-bold uppercase tracking-wider">
          STEP-BY-STEP CALCULATION
        </div>
        <ElRow num="①" label="Total Monthly Income (All Sources)" value={inr(elig.totalIncome)} valueClass="text-emerald-700" />
        <ElRow num="②" label="Total Monthly Expenses" value={inr(elig.totalExpense)} valueClass="text-rose-700" />
        <ElRow num="③" label="Net Monthly Income (①−②)" value={inr(elig.netDisposable)} valueClass="text-emerald-700 font-extrabold" highlight="emerald" />
        <ElRow num="④" label="Existing EMI Obligation" value={inr(elig.emiObligation)} valueClass="text-rose-700" />
        <ElRow num="⑤" label="Max EMI Capacity (50% of Net)" value={inr(elig.maxEmiCapacity)} valueClass="text-slate-700" />
        <ElRow num="⑥" label="Available EMI (⑤−④)" value={inr(elig.availableEmi)} valueClass="text-slate-700" />
        <ElRow num="⑦" label="Proposed EMI (Applied Loan)" value={inr(elig.newEmi)} valueClass="text-slate-700" />
        <ElRow num="⑧" label="FOIR = (④+⑦)÷③×100" value={`${elig.foir.toFixed(0)}%`} valueClass="text-slate-900 font-extrabold" />
        <ElRow num="⑨" label="Total Obligation after New Loan" value={inr(elig.totalObligationAfterNew)} valueClass="text-amber-700 font-bold" highlight="amber" last />
      </div>

      {!hasInput && (
        <div className="mt-3 text-center text-xs text-slate-500 bg-slate-50 rounded-lg py-3">
          Enter income details — the result will show here
        </div>
      )}
    </div>
  );
}

function ElCard({ tone, label, value }: { tone: "green" | "yellow" | "rose"; label: string; value: string }) {
  const map = {
    green: "bg-emerald-50 border-emerald-200 text-emerald-800",
    yellow: "bg-amber-50 border-amber-200 text-amber-900",
    rose: "bg-rose-50 border-rose-200 text-rose-800",
  };
  return (
    <div className={`rounded-lg border ${map[tone]} px-3 py-3 text-center`}>
      <div className="text-[10px] font-bold tracking-wider">{label}</div>
      <div className="text-base font-extrabold mt-0.5">{value}</div>
    </div>
  );
}

function ElRow({
  num,
  label,
  value,
  valueClass,
  highlight,
  last,
}: {
  num: string;
  label: string;
  value: string;
  valueClass?: string;
  highlight?: "emerald" | "amber";
  last?: boolean;
}) {
  const bg =
    highlight === "emerald"
      ? "bg-emerald-50/60"
      : highlight === "amber"
      ? "bg-amber-50/70"
      : "bg-white";
  return (
    <div
      className={`flex items-center justify-between px-4 py-2.5 text-sm ${bg} ${
        last ? "" : "border-b border-dashed border-slate-200"
      }`}
    >
      <div className="text-slate-700">
        <span className="text-slate-500 mr-2">{num}</span>
        {label}
      </div>
      <div className={valueClass ?? "text-slate-700 font-bold"}>{value}</div>
    </div>
  );
}

function PhotosSection({
  photos,
  setPhotos,
}: {
  photos: PhotoEntry[];
  setPhotos: (p: PhotoEntry[]) => void;
}) {
  async function handleFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    const room = 5 - photos.length;
    if (room <= 0) return;
    const next = await Promise.all(
      files.slice(0, room).map(
        (f) =>
          new Promise<PhotoEntry>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve({ label: f.name, data: reader.result as string });
            reader.onerror = reject;
            reader.readAsDataURL(f);
          }),
      ),
    );
    setPhotos([...photos, ...next]);
  }
  function remove(i: number) {
    setPhotos(photos.filter((_, j) => j !== i));
  }
  function setLabel(i: number, label: string) {
    setPhotos(photos.map((p, j) => (j === i ? { ...p, label } : p)));
  }
  const disabled = photos.length >= 5;
  return (
    <div>
      <div className="flex gap-3 mb-4 flex-wrap">
        {/* Gallery upload */}
        <label className={`flex-1 min-w-[140px] cursor-pointer flex flex-col items-center justify-center border-2 border-dashed rounded-xl p-5 text-center transition-colors ${disabled ? "opacity-50 cursor-not-allowed border-slate-200" : "border-slate-300 hover:border-[#1a3c5e]"}`}>
          <input
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={handleFiles}
            disabled={disabled}
          />
          <div className="text-3xl mb-1">🖼️</div>
          <div className="text-sm font-bold">Upload from Gallery</div>
          <div className="text-xs text-slate-500">Select multiple files</div>
        </label>
        {/* Camera capture */}
        <label className={`flex-1 min-w-[140px] cursor-pointer flex flex-col items-center justify-center border-2 border-dashed rounded-xl p-5 text-center transition-colors ${disabled ? "opacity-50 cursor-not-allowed border-slate-200" : "border-blue-300 hover:border-[#1a3c5e] bg-blue-50/40"}`}>
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={handleFiles}
            disabled={disabled}
          />
          <div className="text-3xl mb-1">📷</div>
          <div className="text-sm font-bold">Take Photo with Camera</div>
          <div className="text-xs text-slate-500">Capture directly</div>
        </label>
      </div>
      <div className="text-xs text-slate-500 mb-3 text-center">{photos.length}/5 photos — {disabled ? "limit reached" : `You can add ${5 - photos.length} more`}</div>
      {photos.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {photos.map((p, i) => (
            <div key={i} className="border border-slate-200 rounded-lg overflow-hidden bg-white">
              <div className="aspect-video bg-slate-100">
                <img src={p.data} alt="" className="w-full h-full object-cover" />
              </div>
              <div className="p-2 space-y-1">
                <input
                  value={p.label}
                  onChange={(e) => setLabel(i, e.target.value)}
                  placeholder="Label"
                  className="w-full border border-slate-200 rounded px-2 py-1 text-xs"
                />
                <button onClick={() => remove(i)} className="text-xs text-rose-600 hover:underline">Remove</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ===================================================================
 * BranchClientsView — second tab in the user portal.
 * Shows every client in the user's branch with their PD status,
 * PD pass/fail decision, and HO verification status. Returned items
 * have an "✏️ Edit & Resubmit" button which loads the application
 * back into the user's draft so they can fix and resubmit.
 * ================================================================ */

type BranchRow = {
  clientId: string;
  ilClientId: string;
  loanId: string;
  clientName: string;
  branch: string;
  state: string;
  uploadedAt: number;
  pdStatus: "Pending" | "Done";
  application: {
    id: string;
    ownerUid: string;
    ownerName: string;
    ownerBranch: string;
    status: string;
    decision: string;
    remarks: string;
    submittedAt: number;
    decidedAt: number | null;
  } | null;
};

type BranchResp = {
  ok: boolean;
  branch: string;
  rows: BranchRow[];
  totals: {
    totalClients: number;
    pdPending: number;
    pdDone: number;
    returned: number;
    approved: number;
    rejected: number;
  };
};

function BranchClientsView({
  session,
  onResubmit,
  resubmittingId,
}: {
  session: SessionUser;
  onResubmit: (appId: string) => void;
  resubmittingId: string | null;
}) {
  const [filter, setFilter] = useState<
    "all" | "pending" | "done" | "returned" | "approved" | "rejected"
  >("all");
  const [search, setSearch] = useState("");
  const q = useQuery({
    queryKey: ["pd", "branch-clients"],
    queryFn: () => apiGet<BranchResp>("/pd/branch-clients"),
  });

  const rows = q.data?.rows ?? [];
  const totals = q.data?.totals;

  const filtered = useMemo(() => {
    return rows.filter((r) => {
      if (filter === "pending" && r.pdStatus !== "Pending") return false;
      if (filter === "done" && r.pdStatus !== "Done") return false;
      if (filter === "returned" && r.application?.status !== "Returned") return false;
      if (filter === "approved" && r.application?.status !== "Approved") return false;
      if (filter === "rejected" && r.application?.status !== "Rejected") return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay =
          `${r.clientId} ${r.ilClientId} ${r.loanId} ${r.clientName} ${r.application?.ownerName ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, filter, search]);

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      {/* Header */}
      <div>
        <h1 className="text-xl font-extrabold text-slate-800">
          📋 My Branch Clients
        </h1>
        <p className="text-xs text-slate-500">
          Branch: <b>{session.branch || "—"}</b> · All PD activity for your branch
        </p>
      </div>

      {/* Stat tiles */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        <StatTile label="Total" value={totals?.totalClients ?? 0} active={filter === "all"} onClick={() => setFilter("all")} color="slate" />
        <StatTile label="PD Pending" value={totals?.pdPending ?? 0} active={filter === "pending"} onClick={() => setFilter("pending")} color="amber" />
        <StatTile label="PD Done" value={totals?.pdDone ?? 0} active={filter === "done"} onClick={() => setFilter("done")} color="blue" />
        <StatTile label="Returned" value={totals?.returned ?? 0} active={filter === "returned"} onClick={() => setFilter("returned")} color="rose" />
        <StatTile label="Approved" value={totals?.approved ?? 0} active={filter === "approved"} onClick={() => setFilter("approved")} color="emerald" />
        <StatTile label="Rejected" value={totals?.rejected ?? 0} active={filter === "rejected"} onClick={() => setFilter("rejected")} color="rose" />
      </div>

      {/* Search */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 shadow-sm">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="🔍 Search by Client ID / MFI Loan ID / Loan ID / Name / Officer…"
          className="w-full border border-slate-300 rounded px-3 py-2 text-sm"
        />
      </div>

      {/* List */}
      <div className="bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
        {q.isLoading && <div className="p-6 text-sm text-slate-500 text-center">Loading…</div>}
        {q.isError && (
          <div className="p-6 text-sm text-rose-600 text-center">
            Failed to load branch clients.
          </div>
        )}
        {!q.isLoading && filtered.length === 0 && (
          <div className="p-6 text-sm text-slate-500 text-center">
            No clients found for this filter.
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-sm" style={{ minWidth: "900px" }}>
            <thead className="bg-slate-50">
              <tr className="text-[11px] uppercase text-slate-500">
                <th className="text-left px-3 py-2">Client</th>
                <th className="text-left px-3 py-2">IDs</th>
                <th className="text-left px-3 py-2">PD Status</th>
                <th className="text-left px-3 py-2">PD Decision</th>
                <th className="text-left px-3 py-2">HO Status</th>
                <th className="text-left px-3 py-2">Submitted By</th>
                <th className="text-right px-3 py-2">Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => {
                const a = r.application;
                const isReturned = a?.status === "Returned" || a?.status === "Reopened";
                const isPending = a ? resubmittingId === a.id : false;
                return (
                  <tr key={r.clientId + (a?.id ?? "")} className="border-t border-slate-100 align-top">
                    <td className="px-3 py-2">
                      <div className="font-bold text-slate-800">{r.clientName || "—"}</div>
                      <div className="text-[11px] text-slate-500">{r.state}</div>
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-700 leading-relaxed">
                      <div><span className="text-slate-400">CID:</span> <b>{r.clientId}</b></div>
                      {r.ilClientId && <div><span className="text-slate-400">MFI Loan ID:</span> {r.ilClientId}</div>}
                      {r.loanId && <div><span className="text-slate-400">Loan:</span> {r.loanId}</div>}
                    </td>
                    <td className="px-3 py-2">
                      {r.pdStatus === "Pending" ? (
                        <span className="inline-block bg-amber-100 text-amber-800 text-[11px] font-bold px-2 py-1 rounded">
                          ⏳ PD Pending
                        </span>
                      ) : (
                        <span className="inline-block bg-blue-100 text-blue-800 text-[11px] font-bold px-2 py-1 rounded">
                          ✅ PD Done
                        </span>
                      )}
                      {a && (
                        <div className="text-[10px] text-slate-400 mt-1">
                          {new Date(a.submittedAt).toLocaleDateString("en-IN")}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {a?.decision ? (
                        <span
                          className={`inline-block text-[11px] font-bold px-2 py-1 rounded ${
                            /pass/i.test(a.decision)
                              ? "bg-emerald-100 text-emerald-800"
                              : /fail/i.test(a.decision)
                                ? "bg-rose-100 text-rose-800"
                                : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {/pass/i.test(a.decision) ? "✓ " : /fail/i.test(a.decision) ? "✗ " : ""}
                          {a.decision}
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-300">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {a ? <HoBadge status={a.status} /> : <span className="text-[11px] text-slate-300">—</span>}
                      {isReturned && a?.remarks && (
                        <div className="mt-1 text-[10px] text-rose-700 bg-rose-50 border border-rose-200 rounded px-2 py-1 max-w-[180px]">
                          <b>Admin remarks:</b> {a.remarks}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-700">
                      {a?.ownerName || <span className="text-slate-300">—</span>}
                      {a?.ownerName && (
                        <div className="text-[10px] text-slate-400">{a.ownerBranch}</div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {isReturned && a && (
                        <button
                          onClick={() => onResubmit(a.id)}
                          disabled={isPending || !!resubmittingId}
                          className="text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 px-3 py-1.5 rounded shadow-sm disabled:opacity-60 disabled:cursor-not-allowed"
                          title="Load this application back into your form so you can edit and resubmit"
                        >
                          {isPending ? "⏳ Loading…" : "✏️ Edit & Resubmit"}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function StatTile({
  label,
  value,
  active,
  onClick,
  color,
}: {
  label: string;
  value: number;
  active: boolean;
  onClick: () => void;
  color: "slate" | "amber" | "blue" | "rose" | "emerald";
}) {
  const palette: Record<string, string> = {
    slate: active
      ? "bg-slate-700 text-white border-slate-700"
      : "bg-white text-slate-700 border-slate-200 hover:border-slate-400",
    amber: active
      ? "bg-amber-500 text-white border-amber-500"
      : "bg-white text-amber-700 border-amber-200 hover:border-amber-400",
    blue: active
      ? "bg-blue-600 text-white border-blue-600"
      : "bg-white text-blue-700 border-blue-200 hover:border-blue-400",
    rose: active
      ? "bg-rose-600 text-white border-rose-600"
      : "bg-white text-rose-700 border-rose-200 hover:border-rose-400",
    emerald: active
      ? "bg-emerald-600 text-white border-emerald-600"
      : "bg-white text-emerald-700 border-emerald-200 hover:border-emerald-400",
  };
  return (
    <button
      onClick={onClick}
      className={`text-left rounded-lg border-2 p-3 shadow-sm transition ${palette[color]}`}
    >
      <div className="text-[10px] uppercase font-bold opacity-80">{label}</div>
      <div className="text-2xl font-extrabold leading-tight">{value}</div>
    </button>
  );
}

function HoBadge({ status }: { status: string }) {
  const s = status || "Pending";
  const cls =
    s === "Approved"
      ? "bg-emerald-100 text-emerald-800"
      : s === "Rejected"
        ? "bg-rose-100 text-rose-800"
        : s === "On Hold"
          ? "bg-amber-100 text-amber-800"
          : s === "Returned"
            ? "bg-rose-100 text-rose-800 border border-rose-300"
            : s === "Reopened"
              ? "bg-purple-100 text-purple-800"
              : "bg-slate-100 text-slate-700";
  const icon =
    s === "Approved" ? "✅" : s === "Rejected" ? "❌" : s === "On Hold" ? "⏸️" : s === "Returned" ? "↩️" : s === "Reopened" ? "🔄" : "⏳";
  return (
    <span className={`inline-block text-[11px] font-bold px-2 py-1 rounded ${cls}`}>
      {icon} {s}
    </span>
  );
}
