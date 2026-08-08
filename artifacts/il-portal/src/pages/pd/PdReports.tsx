import { useState } from "react";
import { apiGet } from "../../lib/api";
import { downloadXlsx } from "../../lib/csv";
import { showToast } from "../../components/Toast";
import type { PdApplication } from "./types";
import { calcEligibility } from "./eligibility";

/* ------------------------------------------------------------------ */
/* Types                                                                 */
/* ------------------------------------------------------------------ */

type DashboardClient = {
  source: "master" | "application";
  masterId: number | null;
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
    appliedAmount: number;
  } | null;
};

type ClientsResp = { ok: boolean; rows: DashboardClient[] };

const REPORT_TYPES = [
  {
    id: "submissions",
    icon: "📋",
    title: "User Submissions Detail Report",
    desc: "Full detail of all submitted applications — UID/VID/PAN, Lat/Long, income, decision, everything. Filter by date range and download as Excel.",
    badge: "Most Used",
    badgeColor: "bg-blue-100 text-blue-700",
  },
  {
    id: "branch",
    icon: "🏢",
    title: "Branch-wise Performance Report",
    desc: "Summary per branch — number of submissions, pass/fail/pending, average loan amount, FOIR distribution.",
    badge: "Analysis",
    badgeColor: "bg-purple-100 text-purple-700",
  },
  {
    id: "pending",
    icon: "⏳",
    title: "Pending PD Report",
    desc: "Clients who haven't submitted a PD yet — present in the master file but no application has come in. Includes a branch filter.",
    badge: "Pipeline",
    badgeColor: "bg-amber-100 text-amber-700",
  },
  {
    id: "foir",
    icon: "📊",
    title: "FOIR / Eligibility Analysis Report",
    desc: "Eligibility distribution — Eligible / Borderline / Not Eligible counts, average FOIR per branch, high-risk cases.",
    badge: "Risk",
    badgeColor: "bg-rose-100 text-rose-700",
  },
] as const;

type ReportId = (typeof REPORT_TYPES)[number]["id"];

/* ------------------------------------------------------------------ */
/* Helpers                                                               */
/* ------------------------------------------------------------------ */
const today = new Date().toISOString().slice(0, 10);
const inr = (n: number) =>
  "₹" + new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(n);

/* ------------------------------------------------------------------ */
/* Main Component                                                        */
/* ------------------------------------------------------------------ */

export default function PdReports() {
  const [active, setActive] = useState<ReportId | null>(null);

  return (
    <div className="space-y-6 max-w-[1200px] mx-auto">
      <div>
        <h1 className="text-2xl font-extrabold text-slate-800">📊 Reports</h1>
        <p className="text-sm text-slate-500">
          Data export and analysis — select any report below
        </p>
      </div>

      {/* Report Cards */}
      <div className="grid md:grid-cols-2 gap-4">
        {REPORT_TYPES.map((r) => (
          <button
            key={r.id}
            onClick={() => setActive(active === r.id ? null : r.id)}
            className={`text-left rounded-2xl border p-5 transition-all ${
              active === r.id
                ? "border-[#1a3c5e] bg-[#f0f6ff] shadow-md"
                : "border-slate-200 bg-white hover:border-[#1a3c5e] hover:shadow-sm"
            }`}
          >
            <div className="flex items-start gap-3">
              <span className="text-3xl">{r.icon}</span>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-slate-800 text-sm">{r.title}</span>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${r.badgeColor}`}>
                    {r.badge}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">{r.desc}</p>
              </div>
              <span className="text-slate-400 text-sm font-bold">
                {active === r.id ? "▲" : "▼"}
              </span>
            </div>
          </button>
        ))}
      </div>

      {/* Report Panels */}
      {active === "submissions" && <SubmissionsReport />}
      {active === "branch" && <BranchReport />}
      {active === "pending" && <PendingReport />}
      {active === "foir" && <FoirReport />}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Report 1 — User Submissions Detail                                   */
/* ------------------------------------------------------------------ */

function SubmissionsReport() {
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<PdApplication[] | null>(null);

  async function run() {
    setBusy(true);
    try {
      const q = new URLSearchParams();
      if (from) q.set("from", from);
      if (to) q.set("to", to);
      const data = await apiGet<PdApplication[]>(`/pd/applications?${q}`);
      setRows(data);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Fetch failed", "err");
    } finally {
      setBusy(false);
    }
  }

  function download() {
    if (!rows) return;
    const sheetRows = rows.map((a) => {
      const p = a.payload;
      const elig = calcEligibility(p);
      const totalEmi = a.payload.otherLoans.reduce(
        (s, l) => s + (Number(l.emi) || 0),
        0,
      );
      return {
        // Identity
        "Submitted Date": new Date(a.submittedAt).toLocaleDateString("en-IN"),
        "Submitted Time": new Date(a.submittedAt).toLocaleTimeString("en-IN"),
        "Application ID": a.id,
        "Submitted By (Name)": a.ownerName,
        "Submitted By (Branch)": a.ownerBranch,
        "HO Verification Status": a.status,
        "Admin Remarks": a.remarks ?? "",
        // Client
        "Client ID (IL)": a.clientId,
        "MFI Loan ID": p.ilClientId,
        "IL Loan ID": p.loanId,
        "Client Name": p.name,
        "Father / Husband Name": p.fatherName,
        DOB: p.dob,
        Age: p.age,
        Gender: p.gender,
        "Marital Status": p.marital,
        "Mobile No.": p.mobile,
        "Alt Mobile": p.altMobile,
        "Current Address": p.address,
        "Permanent Address": p.permAddress,
        State: p.state,
        PIN: p.pin,
        Branch: p.branch,
        Occupation: p.occupation,
        "Residence Stability": p.residenceStability,
        "Distance from Branch (km)": p.distanceFromBranch,
        "Client Type": p.clientType,
        // KYC
        "Applicant UID": p.applicantUID,
        "Applicant VID": p.applicantVID,
        "Applicant PAN": p.applicantPAN,
        // Co-Applicant
        "Co-Applicant Name": p.caName,
        "Co-Applicant Relation": p.caRelation,
        "Co-Applicant DOB": p.caDob,
        "Co-Applicant Gender": p.caGender,
        "Co-Applicant Mobile": p.caMobile,
        "Co-Applicant Occupation": p.caOccupation,
        "Co-Applicant UID": p.caUID,
        "Co-Applicant VID": p.caVID,
        "Co-Applicant PAN": p.caPAN,
        // Bank
        "Bank 1 Name": p.bk1Name,
        "Bank 1 A/C No": p.bk1AccNo,
        "Bank 1 Type": p.bk1Type,
        "Bank 2 Name": p.bk2Name,
        "Bank 2 A/C No": p.bk2AccNo,
        // Eligibility Inputs
        "Business Turnover (₹/mo)": p.ei_turnover,
        "Business Margin (%)": p.ei_margin,
        "Business Expenses (₹/mo)": p.ei_bizexp,
        "Total Land (Vigha)": p.ei_total_land,
        "Season 1 Crop": p.ei_s1_crop,
        "Season 1 Per Vigha (₹)": p.ei_s1_per_vigha,
        "Season 2 Crop": p.ei_s2_crop,
        "Season 2 Per Vigha (₹)": p.ei_s2_per_vigha,
        "Season 3 Crop": p.ei_s3_crop,
        "Season 3 Per Vigha (₹)": p.ei_s3_per_vigha,
        "Other Income Name": p.ei_other_name,
        "Other Income (₹/mo)": p.ei_other_income,
        "HH Expense (₹/mo)": p.ei_hh_exp,
        "Applied Loan (₹)": p.ei_applied,
        "Tenure (Months)": p.ei_tenure,
        "ROI (% p.a.)": p.ei_roi,
        // Eligibility Computed
        "Business Net Income (₹/mo)": Math.round(elig.bizNet),
        "Milk Net Income (₹/mo)": Math.round(elig.milkNet),
        "Agri Monthly Income (₹/mo)": Math.round(elig.agriMonthly),
        "Total Income (₹/mo)": Math.round(elig.totalIncome),
        "Net Disposable (₹/mo)": Math.round(elig.netDisposable),
        "Existing EMI Obligation (₹/mo)": totalEmi,
        "Proposed New EMI (₹/mo)": Math.round(elig.newEmi),
        "Total EMI after Loan (₹/mo)": Math.round(elig.totalNewEmi),
        "FOIR (%)": elig.foir.toFixed(2),
        "Max EMI Capacity (₹/mo)": Math.round(elig.maxEmiCapacity),
        "Eligible Loan Amount (₹)": Math.round(elig.eligibleLoan),
        "Eligibility Decision": elig.decision,
        // Case Study
        "PD Decision": p.decision,
        "Decision Remark": p.decisionRemark,
        "Case Study (excerpt)": p.caseStudy?.slice(0, 200),
        // References
        "Ref 1 Name": p.ref1Name,
        "Ref 1 Relation": p.ref1Relation,
        "Ref 1 Mobile": p.ref1Mobile,
        "Ref 1 Verified": p.ref1Verified,
        "Ref 2 Name": p.ref2Name,
        "Ref 2 Relation": p.ref2Relation,
        "Ref 2 Mobile": p.ref2Mobile,
        "Ref 2 Verified": p.ref2Verified,
        // EMP
        "EMP Name": p.emp_name,
        "EMP Code": p.emp_code,
        "EMP Designation": p.emp_designation,
        "EMP Branch": p.emp_branch,
        "EMP Date": p.emp_date,
        // Location
        "Submit Latitude": p.submitLat,
        "Submit Longitude": p.submitLng,
        "Google Maps Link":
          p.submitLat && p.submitLng
            ? `https://maps.google.com/?q=${p.submitLat},${p.submitLng}`
            : "",
      };
    });

    downloadXlsx(`submissions-detail-${from}_to_${to}.xlsx`, [
      { name: "Submissions", rows: sheetRows },
    ]);
  }

  return (
    <ReportPanel title="📋 User Submissions Detail Report">
      <DateRangeBar
        from={from} to={to}
        onFrom={setFrom} onTo={setTo}
        onRun={run} busy={busy}
        onDownload={download}
        canDownload={!!rows && rows.length > 0}
        downloadLabel="📥 Download Excel (Full Detail)"
        count={rows?.length}
      />

      {rows && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden mt-4">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-3">
            <span className="font-bold text-slate-800">{rows.length} application(s)</span>
            <span className="text-xs text-slate-500">
              · {rows.filter((r) => r.payload.decision === "Pass").length} Pass ·{" "}
              {rows.filter((r) => r.payload.decision === "Fail").length} Fail ·{" "}
              {rows.filter((r) => !r.payload.decision).length} Pending Decision
            </span>
          </div>
          <div className="overflow-auto max-h-[55vh]">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase text-slate-500 sticky top-0">
                <tr>
                  <th className="text-left px-3 py-2 whitespace-nowrap">Submitted</th>
                  <th className="text-left px-3 py-2">Client ID</th>
                  <th className="text-left px-3 py-2">Name</th>
                  <th className="text-left px-3 py-2">Submitted By</th>
                  <th className="text-left px-3 py-2">Branch</th>
                  <th className="text-left px-3 py-2">Decision</th>
                  <th className="text-left px-3 py-2">HO Status</th>
                  <th className="text-right px-3 py-2">Applied</th>
                  <th className="text-left px-3 py-2">FOIR%</th>
                  <th className="text-left px-3 py-2">Lat/Lng</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr><td colSpan={10} className="px-3 py-8 text-center text-slate-400">No applications in this range</td></tr>
                )}
                {rows.map((a) => {
                  const elig = calcEligibility(a.payload);
                  const hasLoc = a.payload.submitLat && a.payload.submitLng;
                  return (
                    <tr key={a.id} className="border-t border-slate-100 hover:bg-slate-50">
                      <td className="px-3 py-1.5 whitespace-nowrap">
                        <div>{new Date(a.submittedAt).toLocaleDateString("en-IN")}</div>
                        <div className="text-[10px] text-slate-400">
                          {new Date(a.submittedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                        </div>
                      </td>
                      <td className="px-3 py-1.5 font-mono">{a.clientId}</td>
                      <td className="px-3 py-1.5 font-semibold">{a.clientName}</td>
                      <td className="px-3 py-1.5">{a.ownerName}</td>
                      <td className="px-3 py-1.5">{a.ownerBranch || a.payload.branch}</td>
                      <td className="px-3 py-1.5">
                        <DecBadge v={a.payload.decision} />
                      </td>
                      <td className="px-3 py-1.5">
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                          a.status === "Approved" ? "bg-emerald-100 text-emerald-700" :
                          a.status === "Rejected" ? "bg-rose-100 text-rose-700" :
                          "bg-slate-100 text-slate-600"
                        }`}>{a.status}</span>
                      </td>
                      <td className="px-3 py-1.5 text-right font-semibold">
                        {a.payload.ei_applied ? `₹${Number(a.payload.ei_applied).toLocaleString("en-IN")}` : "—"}
                      </td>
                      <td className="px-3 py-1.5">
                        <span className={`font-bold ${
                          elig.foir > 55 ? "text-rose-600" :
                          elig.foir > 50 ? "text-amber-600" :
                          elig.foir > 0 ? "text-emerald-600" : "text-slate-400"
                        }`}>
                          {elig.foir > 0 ? elig.foir.toFixed(1) + "%" : "—"}
                        </span>
                      </td>
                      <td className="px-3 py-1.5">
                        {hasLoc ? (
                          <a
                            href={`https://maps.google.com/?q=${a.payload.submitLat},${a.payload.submitLng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-600 underline text-[10px]"
                          >
                            📍 Map
                          </a>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </ReportPanel>
  );
}

/* ------------------------------------------------------------------ */
/* Report 2 — Branch-wise Performance                                   */
/* ------------------------------------------------------------------ */

function BranchReport() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<PdApplication[] | null>(null);

  async function run() {
    setBusy(true);
    try {
      const q = new URLSearchParams();
      if (from) q.set("from", from);
      if (to) q.set("to", to);
      const data = await apiGet<PdApplication[]>(`/pd/applications?${q}`);
      setRows(data);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Fetch failed", "err");
    } finally {
      setBusy(false);
    }
  }

  const branchSummary = (() => {
    if (!rows) return [];
    const map = new Map<string, { total: number; pass: number; fail: number; pending: number; totalAmt: number; foirSum: number; foirCount: number; borderline: number; notElig: number }>();
    for (const a of rows) {
      const br = a.ownerBranch || a.payload.branch || "Unknown";
      if (!map.has(br)) map.set(br, { total: 0, pass: 0, fail: 0, pending: 0, totalAmt: 0, foirSum: 0, foirCount: 0, borderline: 0, notElig: 0 });
      const b = map.get(br)!;
      b.total++;
      if (a.payload.decision === "Pass") b.pass++;
      else if (a.payload.decision === "Fail") b.fail++;
      else b.pending++;
      b.totalAmt += Number(a.payload.ei_applied) || 0;
      const elig = calcEligibility(a.payload);
      if (elig.foir > 0) { b.foirSum += elig.foir; b.foirCount++; }
      if (elig.decision === "Borderline") b.borderline++;
      if (elig.decision === "Not Eligible") b.notElig++;
    }
    return Array.from(map.entries())
      .map(([branch, v]) => ({ branch, ...v, avgAmt: v.total ? v.totalAmt / v.total : 0, avgFoir: v.foirCount ? v.foirSum / v.foirCount : 0 }))
      .sort((a, b) => b.total - a.total);
  })();

  function download() {
    if (!branchSummary.length) return;
    downloadXlsx(`branch-performance-${from || "all"}_to_${to || "all"}.xlsx`, [{
      name: "Branch Summary",
      rows: branchSummary.map((b) => ({
        Branch: b.branch,
        "Total Submissions": b.total,
        Pass: b.pass,
        Fail: b.fail,
        "Pending Decision": b.pending,
        "Pass Rate (%)": b.total ? ((b.pass / b.total) * 100).toFixed(1) : "0",
        "Avg Loan Applied (₹)": Math.round(b.avgAmt),
        "Total Applied (₹)": Math.round(b.totalAmt),
        "Avg FOIR (%)": b.avgFoir.toFixed(1),
        "FOIR Borderline Cases": b.borderline,
        "FOIR Not Eligible Cases": b.notElig,
      })),
    }]);
  }

  return (
    <ReportPanel title="🏢 Branch-wise Performance Report">
      <DateRangeBar
        from={from} to={to}
        onFrom={setFrom} onTo={setTo}
        onRun={run} busy={busy}
        onDownload={download}
        canDownload={branchSummary.length > 0}
        downloadLabel="📥 Download Excel"
        count={rows?.length}
        optional
      />

      {branchSummary.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden mt-4">
          <div className="overflow-auto max-h-[55vh]">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase text-slate-500 sticky top-0">
                <tr>
                  <th className="text-left px-3 py-2">Branch</th>
                  <th className="text-center px-3 py-2">Total</th>
                  <th className="text-center px-3 py-2">Pass</th>
                  <th className="text-center px-3 py-2">Fail</th>
                  <th className="text-center px-3 py-2">Pending</th>
                  <th className="text-center px-3 py-2">Pass Rate</th>
                  <th className="text-right px-3 py-2">Total Applied</th>
                  <th className="text-right px-3 py-2">Avg Applied</th>
                  <th className="text-center px-3 py-2">Avg FOIR</th>
                  <th className="text-center px-3 py-2">Borderline</th>
                  <th className="text-center px-3 py-2">Not Eligible</th>
                </tr>
              </thead>
              <tbody>
                {branchSummary.map((b) => (
                  <tr key={b.branch} className="border-t border-slate-100 hover:bg-slate-50">
                    <td className="px-3 py-2 font-semibold">{b.branch}</td>
                    <td className="px-3 py-2 text-center font-bold">{b.total}</td>
                    <td className="px-3 py-2 text-center text-emerald-700 font-bold">{b.pass}</td>
                    <td className="px-3 py-2 text-center text-rose-700 font-bold">{b.fail}</td>
                    <td className="px-3 py-2 text-center text-slate-500">{b.pending}</td>
                    <td className="px-3 py-2 text-center">
                      <span className={`font-bold ${b.total && (b.pass / b.total) >= 0.7 ? "text-emerald-700" : "text-amber-700"}`}>
                        {b.total ? ((b.pass / b.total) * 100).toFixed(0) + "%" : "—"}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-semibold">{inr(b.totalAmt)}</td>
                    <td className="px-3 py-2 text-right">{inr(b.avgAmt)}</td>
                    <td className="px-3 py-2 text-center">
                      <span className={`font-bold ${b.avgFoir > 55 ? "text-rose-600" : b.avgFoir > 50 ? "text-amber-600" : "text-emerald-600"}`}>
                        {b.avgFoir > 0 ? b.avgFoir.toFixed(1) + "%" : "—"}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-center text-amber-700 font-bold">{b.borderline || "—"}</td>
                    <td className="px-3 py-2 text-center text-rose-700 font-bold">{b.notElig || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </ReportPanel>
  );
}

/* ------------------------------------------------------------------ */
/* Report 3 — Pending PD                                                */
/* ------------------------------------------------------------------ */

function PendingReport() {
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<DashboardClient[] | null>(null);
  const [branchFilter, setBranchFilter] = useState("");

  async function run() {
    setBusy(true);
    try {
      const data = await apiGet<ClientsResp>("/pd/dashboard-clients");
      setRows(data.rows.filter((c) => c.pdStatus === "Pending"));
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Fetch failed", "err");
    } finally {
      setBusy(false);
    }
  }

  const branches = rows
    ? Array.from(new Set(rows.map((r) => r.branch).filter(Boolean))).sort()
    : [];

  const filtered = rows
    ? rows.filter((r) => !branchFilter || r.branch === branchFilter)
    : [];

  function download() {
    if (!filtered.length) return;
    downloadXlsx(`pending-pd-${new Date().toISOString().slice(0, 10)}.xlsx`, [{
      name: "Pending PD",
      rows: filtered.map((c) => ({
        "Client ID": c.clientId,
        "MFI Loan ID": c.ilClientId,
        "IL Loan ID": c.loanId,
        "Client Name": c.clientName,
        Branch: c.branch,
        State: c.state,
        "Master Uploaded On": new Date(c.uploadedAt).toLocaleDateString("en-IN"),
        "Days Since Upload": Math.floor((Date.now() - c.uploadedAt) / 86400000),
      })),
    }]);
  }

  return (
    <ReportPanel title="⏳ Pending PD Report">
      <div className="flex gap-3 flex-wrap items-center">
        <button
          onClick={run}
          disabled={busy}
          className="px-5 py-2 text-sm font-bold bg-[#1a3c5e] text-white rounded-lg disabled:opacity-60"
        >
          {busy ? "Loading…" : "🔍 Load Pending Clients"}
        </button>
        {rows && (
          <>
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
            >
              <option value="">All Branches ({rows.length})</option>
              {branches.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
            <button
              onClick={download}
              disabled={!filtered.length}
              className="px-4 py-2 text-sm font-bold bg-emerald-600 text-white rounded-lg disabled:opacity-60"
            >
              📥 Download Excel ({filtered.length})
            </button>
          </>
        )}
      </div>

      {filtered.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden mt-4">
          <div className="overflow-auto max-h-[55vh]">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase text-slate-500 sticky top-0">
                <tr>
                  <th className="text-left px-3 py-2">Client ID</th>
                  <th className="text-left px-3 py-2">MFI Loan ID</th>
                  <th className="text-left px-3 py-2">Name</th>
                  <th className="text-left px-3 py-2">Branch</th>
                  <th className="text-left px-3 py-2">State</th>
                  <th className="text-left px-3 py-2">Uploaded On</th>
                  <th className="text-center px-3 py-2">Days Pending</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => {
                  const days = Math.floor((Date.now() - c.uploadedAt) / 86400000);
                  return (
                    <tr key={`${c.clientId}-${c.masterId}`} className="border-t border-slate-100 hover:bg-slate-50">
                      <td className="px-3 py-1.5 font-mono">{c.clientId}</td>
                      <td className="px-3 py-1.5 font-mono text-slate-500">{c.ilClientId || "—"}</td>
                      <td className="px-3 py-1.5 font-semibold">{c.clientName}</td>
                      <td className="px-3 py-1.5">{c.branch}</td>
                      <td className="px-3 py-1.5">{c.state}</td>
                      <td className="px-3 py-1.5">{new Date(c.uploadedAt).toLocaleDateString("en-IN")}</td>
                      <td className="px-3 py-1.5 text-center">
                        <span className={`font-bold px-1.5 py-0.5 rounded text-[10px] ${
                          days > 7 ? "bg-rose-100 text-rose-700" :
                          days > 3 ? "bg-amber-100 text-amber-700" :
                          "bg-slate-100 text-slate-600"
                        }`}>{days}d</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </ReportPanel>
  );
}

/* ------------------------------------------------------------------ */
/* Report 4 — FOIR / Eligibility Analysis                              */
/* ------------------------------------------------------------------ */

function FoirReport() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<PdApplication[] | null>(null);

  async function run() {
    setBusy(true);
    try {
      const q = new URLSearchParams();
      if (from) q.set("from", from);
      if (to) q.set("to", to);
      const data = await apiGet<PdApplication[]>(`/pd/applications?${q}`);
      setRows(data);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Fetch failed", "err");
    } finally {
      setBusy(false);
    }
  }

  const analysed = rows
    ? rows.map((a) => {
        const elig = calcEligibility(a.payload);
        return { a, elig };
      })
    : [];

  const eligible = analysed.filter((x) => x.elig.decision === "Eligible").length;
  const borderline = analysed.filter((x) => x.elig.decision === "Borderline").length;
  const notElig = analysed.filter((x) => x.elig.decision === "Not Eligible").length;
  const na = analysed.filter((x) => x.elig.decision === "—").length;
  const highRisk = analysed.filter((x) => x.elig.foir > 55);

  function download() {
    if (!analysed.length) return;
    downloadXlsx(`foir-analysis-${from || "all"}_to_${to || "all"}.xlsx`, [
      {
        name: "FOIR Analysis",
        rows: analysed.map(({ a, elig }) => ({
          "Application ID": a.id,
          "Client Name": a.clientName,
          "Submitted By": a.ownerName,
          Branch: a.ownerBranch || a.payload.branch,
          "Submitted Date": new Date(a.submittedAt).toLocaleDateString("en-IN"),
          "Applied Loan (₹)": a.payload.ei_applied,
          "Net Income (₹/mo)": Math.round(elig.netDisposable),
          "Total EMI (₹/mo)": Math.round(elig.totalNewEmi),
          "FOIR (%)": elig.foir.toFixed(2),
          "Eligibility Decision": elig.decision,
          "PD Decision": a.payload.decision,
          "HO Status": a.status,
        })),
      },
      {
        name: "High Risk (FOIR > 55%)",
        rows: highRisk.map(({ a, elig }) => ({
          "Client Name": a.clientName,
          "Client ID": a.clientId,
          Branch: a.ownerBranch || a.payload.branch,
          "FOIR (%)": elig.foir.toFixed(2),
          "Net Income (₹/mo)": Math.round(elig.netDisposable),
          "Total EMI (₹/mo)": Math.round(elig.totalNewEmi),
          "Applied Loan (₹)": a.payload.ei_applied,
          "PD Decision": a.payload.decision,
        })),
      },
    ]);
  }

  return (
    <ReportPanel title="📊 FOIR / Eligibility Analysis Report">
      <DateRangeBar
        from={from} to={to}
        onFrom={setFrom} onTo={setTo}
        onRun={run} busy={busy}
        onDownload={download}
        canDownload={analysed.length > 0}
        downloadLabel="📥 Download Excel (2 Sheets)"
        count={rows?.length}
        optional
      />

      {analysed.length > 0 && (
        <>
          {/* Summary cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4">
            {[
              { label: "Eligible (≤50%)", value: eligible, color: "bg-emerald-500" },
              { label: "Borderline (51–55%)", value: borderline, color: "bg-amber-500" },
              { label: "Not Eligible (>55%)", value: notElig, color: "bg-rose-500" },
              { label: "N/A (no data)", value: na, color: "bg-slate-400" },
            ].map((c) => (
              <div key={c.label} className={`${c.color} text-white rounded-xl p-4`}>
                <div className="text-3xl font-extrabold">{c.value}</div>
                <div className="text-xs mt-1 opacity-90">{c.label}</div>
              </div>
            ))}
          </div>

          {/* High risk table */}
          {highRisk.length > 0 && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl overflow-hidden mt-4">
              <div className="px-4 py-3 border-b border-rose-200">
                <span className="font-bold text-rose-800">⚠️ High Risk Cases — FOIR &gt; 55% ({highRisk.length})</span>
              </div>
              <div className="overflow-auto max-h-[40vh]">
                <table className="w-full text-xs">
                  <thead className="bg-rose-100 text-[10px] uppercase text-rose-700 sticky top-0">
                    <tr>
                      <th className="text-left px-3 py-2">Name</th>
                      <th className="text-left px-3 py-2">Branch</th>
                      <th className="text-center px-3 py-2">FOIR %</th>
                      <th className="text-right px-3 py-2">Net Income</th>
                      <th className="text-right px-3 py-2">Total EMI</th>
                      <th className="text-left px-3 py-2">PD Decision</th>
                    </tr>
                  </thead>
                  <tbody>
                    {highRisk.map(({ a, elig }) => (
                      <tr key={a.id} className="border-t border-rose-100">
                        <td className="px-3 py-1.5 font-semibold">{a.clientName}</td>
                        <td className="px-3 py-1.5">{a.ownerBranch || a.payload.branch}</td>
                        <td className="px-3 py-1.5 text-center font-bold text-rose-700">
                          {elig.foir.toFixed(1)}%
                        </td>
                        <td className="px-3 py-1.5 text-right">{inr(elig.netDisposable)}</td>
                        <td className="px-3 py-1.5 text-right">{inr(elig.totalNewEmi)}</td>
                        <td className="px-3 py-1.5">
                          <DecBadge v={a.payload.decision} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </ReportPanel>
  );
}

/* ------------------------------------------------------------------ */
/* Shared Sub-Components                                                 */
/* ------------------------------------------------------------------ */

function ReportPanel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-[#1a3c5e]/20 rounded-2xl p-5 space-y-4 shadow-sm">
      <h2 className="text-base font-extrabold text-[#1a3c5e]">{title}</h2>
      {children}
    </div>
  );
}

function DateRangeBar({
  from, to, onFrom, onTo, onRun, busy,
  onDownload, canDownload, downloadLabel,
  count, optional,
}: {
  from: string; to: string;
  onFrom: (v: string) => void; onTo: (v: string) => void;
  onRun: () => void; busy: boolean;
  onDownload: () => void; canDownload: boolean; downloadLabel: string;
  count?: number; optional?: boolean;
}) {
  return (
    <div className="flex gap-3 flex-wrap items-end">
      <div>
        <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
          From {optional && <span className="text-slate-400">(optional)</span>}
        </label>
        <input type="date" value={from} onChange={(e) => onFrom(e.target.value)}
          className="border border-slate-300 rounded-lg px-3 py-2 text-sm" />
      </div>
      <div>
        <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
          To {optional && <span className="text-slate-400">(optional)</span>}
        </label>
        <input type="date" value={to} onChange={(e) => onTo(e.target.value)}
          className="border border-slate-300 rounded-lg px-3 py-2 text-sm" />
      </div>
      <button onClick={onRun} disabled={busy}
        className="px-5 py-2 text-sm font-bold bg-[#1a3c5e] text-white rounded-lg disabled:opacity-60">
        {busy ? "Loading…" : "🔍 Run Report"}
      </button>
      {count != null && (
        <span className="text-xs font-bold text-slate-600 py-2">{count} record(s)</span>
      )}
      <button onClick={onDownload} disabled={!canDownload}
        className="px-4 py-2 text-sm font-bold bg-emerald-600 text-white rounded-lg disabled:opacity-60 ml-auto">
        {downloadLabel}
      </button>
    </div>
  );
}

function DecBadge({ v }: { v: string }) {
  if (!v) return <span className="text-slate-300 text-[10px]">—</span>;
  return (
    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
      v === "Pass" ? "bg-emerald-100 text-emerald-700" :
      v === "Fail" ? "bg-rose-100 text-rose-700" :
      "bg-slate-100 text-slate-600"
    }`}>{v}</span>
  );
}
