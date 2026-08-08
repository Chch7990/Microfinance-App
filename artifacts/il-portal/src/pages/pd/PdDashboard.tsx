import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost } from "../../lib/api";
import { showToast } from "../../components/Toast";
import { downloadXlsx } from "../../lib/csv";
import type { PdApplication, PdPayload } from "./types";
import { calcEligibility } from "./eligibility";
import { downloadPdReportXlsx } from "./pdReport";

/* ------------------------- Types ------------------------- */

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
  master: Record<string, unknown> | null;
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
    appliedAmount: number;
  } | null;
};

type ClientsResp = {
  ok: boolean;
  rows: DashboardClient[];
  totals: {
    totalClients: number;
    pdPending: number;
    pdDone: number;
    approved: number;
    rejected: number;
    onHold: number;
    pendingReview: number;
  };
};

type StatsResp = {
  ok: boolean;
  byStatus: { status: string; count: number }[];
  byBranch: { branch: string; count: number }[];
  byDecision: { decision: string; count: number }[];
  byDay: { date: string; count: number }[];
  totals: { todayCount: number; recentCount: number; recentAppliedAmount: number };
};

type FullResp = {
  ok: boolean;
  application: PdApplication;
  masterClient: Record<string, unknown> | null;
  adminOtherLoans: Record<string, unknown>[];
};

type DetailTab =
  | "applicant"
  | "coapplicant"
  | "family"
  | "bank"
  | "otherloans"
  | "eligibility"
  | "reference"
  | "casestudy"
  | "photos"
  | "empdetails";

const TABS: { id: DetailTab; label: string; icon: string }[] = [
  { id: "applicant", label: "Applicant Details", icon: "👤" },
  { id: "coapplicant", label: "Co-applicant", icon: "👥" },
  { id: "family", label: "Family Details", icon: "🏠" },
  { id: "bank", label: "Bank Accounts", icon: "🏦" },
  { id: "otherloans", label: "Other Loans", icon: "📑" },
  { id: "eligibility", label: "Eligibility Calc", icon: "✅" },
  { id: "reference", label: "Reference Check", icon: "📞" },
  { id: "casestudy", label: "Case Study", icon: "📝" },
  { id: "photos", label: "Photos Upload", icon: "📷" },
  { id: "empdetails", label: "EMP Details", icon: "🪪" },
];

const inr = (n: number) =>
  "₹" + new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(n);

/* ------------------------- Component ------------------------- */

export default function PdDashboard() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [pdStatusFilter, setPdStatusFilter] = useState<"" | "Pending" | "Done">("");
  const [statusFilter, setStatusFilter] = useState("");
  const [decisionFilter, setDecisionFilter] = useState("");
  const [branchFilter, setBranchFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [pendingDetail, setPendingDetail] = useState<DashboardClient | null>(null);
  const [detailAppId, setDetailAppId] = useState<string | null>(null);
  const [tab, setTab] = useState<DetailTab>("applicant");
  const [remarks, setRemarks] = useState("");

  const clients = useQuery({
    queryKey: ["pd", "dashboard-clients"],
    queryFn: () => apiGet<ClientsResp>("/pd/dashboard-clients"),
  });

  const stats = useQuery({
    queryKey: ["pd", "stats"],
    queryFn: () => apiGet<StatsResp>("/pd/applications-stats"),
  });

  const full = useQuery({
    enabled: !!detailAppId,
    queryKey: ["pd", "full", detailAppId],
    queryFn: () => apiGet<FullResp>(`/pd/applications/${detailAppId}/full`),
  });

  const setStatus = useMutation({
    mutationFn: (v: { id: string; status: string; remarks?: string }) =>
      apiPost<{ ok: boolean }>(`/pd/applications/${v.id}/status`, {
        status: v.status,
        remarks: v.remarks ?? "",
      }),
    onSuccess: () => {
      showToast("Status updated", "ok");
      qc.invalidateQueries({ queryKey: ["pd"] });
    },
    onError: (e: Error) => showToast(e.message, "err"),
  });

  const returnToUser = useMutation({
    mutationFn: (v: { id: string; remarks: string }) =>
      apiPost<{ ok: boolean }>(`/pd/applications/${v.id}/return`, {
        remarks: v.remarks,
      }),
    onSuccess: () => {
      showToast("↩️ Application sent back to user", "ok");
      qc.invalidateQueries({ queryKey: ["pd"] });
    },
    onError: (e: Error) => showToast(e.message, "err"),
  });

  function openDoneDetail(c: DashboardClient) {
    if (!c.application) return;
    setDetailAppId(c.application.id);
    setTab("applicant");
    setRemarks(c.application.remarks ?? "");
  }

  function openPendingDetail(c: DashboardClient) {
    setPendingDetail(c);
  }

  function closeDetail() {
    setDetailAppId(null);
    setPendingDetail(null);
    setRemarks("");
  }

  const list = clients.data?.rows ?? [];
  const totals = clients.data?.totals;

  const branchOptions = useMemo(() => {
    const s = new Set<string>();
    for (const c of list) {
      if (c.branch) s.add(c.branch);
      if (c.application?.ownerBranch) s.add(c.application.ownerBranch);
    }
    return Array.from(s).sort();
  }, [list]);

  const filtered = useMemo(() => {
    return list.filter((c) => {
      if (pdStatusFilter && c.pdStatus !== pdStatusFilter) return false;
      if (statusFilter && (c.application?.status ?? "") !== statusFilter) return false;
      if (decisionFilter) {
        const d = c.application?.decision ?? "";
        if (decisionFilter === "—" ? d !== "" : d !== decisionFilter) return false;
      }
      if (branchFilter) {
        const b1 = c.branch;
        const b2 = c.application?.ownerBranch ?? "";
        if (b1 !== branchFilter && b2 !== branchFilter) return false;
      }
      const ts = c.application?.submittedAt ?? c.uploadedAt;
      if (fromDate) {
        const t = new Date(fromDate).getTime();
        if (!Number.isNaN(t) && ts < t) return false;
      }
      if (toDate) {
        const t = new Date(toDate).getTime() + 24 * 60 * 60 * 1000 - 1;
        if (!Number.isNaN(t) && ts > t) return false;
      }
      if (search) {
        const s = search.toLowerCase();
        const il = c.ilClientId.toLowerCase();
        const cid = c.clientId.toLowerCase();
        const name = c.clientName.toLowerCase();
        const owner = (c.application?.ownerName ?? "").toLowerCase();
        if (!cid.includes(s) && !il.includes(s) && !name.includes(s) && !owner.includes(s))
          return false;
      }
      return true;
    });
  }, [list, search, pdStatusFilter, statusFilter, decisionFilter, branchFilter, fromDate, toDate]);

  const filteredAppliedSum = useMemo(
    () => filtered.reduce((sum, c) => sum + (c.application?.appliedAmount ?? 0), 0),
    [filtered],
  );

  const detail = full.data?.application;
  const isPendingModal = !!pendingDetail;

  return (
    <div className="space-y-6 max-w-[1400px] mx-auto">
      {/* Header */}
      <div className="flex items-end justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-800">📊 PD Admin Dashboard</h1>
          <p className="text-sm text-slate-500">
            Sare uploaded clients · PD pending vs done · pass / fail decisions · full client view
          </p>
        </div>
        <div className="text-xs font-semibold text-slate-500">
          Aaj submit:{" "}
          <span className="text-slate-800">{stats.data?.totals.todayCount ?? 0}</span> · 14d
          submit: <span className="text-slate-800">{stats.data?.totals.recentCount ?? 0}</span> ·
          14d applied amount:{" "}
          <span className="text-slate-800">{inr(stats.data?.totals.recentAppliedAmount ?? 0)}</span>
        </div>
      </div>

      {/* Stat cards — focus on master roster + PD pipeline */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <StatCard
          label="Total Clients"
          value={totals?.totalClients ?? 0}
          hint="Master upload"
          gradient="from-slate-600 to-slate-800"
        />
        <StatCard
          label="PD Pending"
          value={totals?.pdPending ?? 0}
          hint="User has not submitted yet"
          gradient="from-amber-500 to-orange-600"
        />
        <StatCard
          label="PD Done"
          value={totals?.pdDone ?? 0}
          hint="User submit kar chuka"
          gradient="from-blue-500 to-blue-700"
        />
        <StatCard
          label="Approved"
          value={totals?.approved ?? 0}
          hint="Admin pass"
          gradient="from-emerald-500 to-emerald-700"
        />
        <StatCard
          label="Rejected"
          value={totals?.rejected ?? 0}
          hint="Admin fail"
          gradient="from-rose-500 to-rose-700"
        />
        <StatCard
          label="Pending Review"
          value={totals?.pendingReview ?? 0}
          hint="Submit but not decided"
          gradient="from-purple-500 to-purple-700"
        />
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 space-y-2">
        <div className="flex gap-2 flex-wrap items-center">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="🔍 Search MFI Loan ID / Client ID / Name / Submitter…"
            className="flex-1 min-w-[240px] border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
          <select
            value={pdStatusFilter}
            onChange={(e) => setPdStatusFilter(e.target.value as "" | "Pending" | "Done")}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
          >
            <option value="">All PD Status</option>
            <option value="Pending">PD Pending</option>
            <option value="Done">PD Done</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
          >
            <option value="">All Approval</option>
            <option>Pending</option>
            <option>Approved</option>
            <option>Rejected</option>
            <option>On Hold</option>
          </select>
          <select
            value={decisionFilter}
            onChange={(e) => setDecisionFilter(e.target.value)}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
          >
            <option value="">All Decisions</option>
            <option>Pass</option>
            <option>Fail</option>
            <option value="—">Not Decided</option>
          </select>
          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
          >
            <option value="">All Branches</option>
            {branchOptions.map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        </div>
        <div className="flex gap-2 flex-wrap items-center">
          <label className="text-xs text-slate-500 font-bold">From</label>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm"
          />
          <label className="text-xs text-slate-500 font-bold">To</label>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm"
          />
          <button
            onClick={() => {
              setSearch("");
              setPdStatusFilter("");
              setStatusFilter("");
              setDecisionFilter("");
              setBranchFilter("");
              setFromDate("");
              setToDate("");
            }}
            className="text-xs font-bold border border-slate-300 hover:bg-slate-100 rounded px-3 py-1.5"
          >
            ↺ Reset
          </button>
          <div className="ml-auto flex items-center gap-3">
            <span className="text-xs text-slate-500">
              Showing <b className="text-slate-800">{filtered.length}</b> of{" "}
              <b className="text-slate-800">{list.length}</b> · Applied total:{" "}
              <b className="text-slate-800">{inr(filteredAppliedSum)}</b>
            </span>
            <button
              onClick={() => {
                const rows = filtered.map((c) => ({
                  "MFI Loan ID": c.ilClientId,
                  "Client ID": c.clientId,
                  "IL Loan ID": c.loanId,
                  "Client Name": c.clientName,
                  Branch: c.branch,
                  State: c.state,
                  "Master Uploaded": new Date(c.uploadedAt).toLocaleString("en-IN"),
                  "PD Status": c.pdStatus,
                  "Submitted At": c.application
                    ? new Date(c.application.submittedAt).toLocaleString("en-IN")
                    : "",
                  "Submitted By": c.application?.ownerName ?? "",
                  "Submitter Branch": c.application?.ownerBranch ?? "",
                  "Applied Amount": c.application?.appliedAmount ?? "",
                  "PD Decision": c.application?.decision ?? "",
                  "HO Verification Status": c.application?.status ?? "",
                  "Admin Remarks": c.application?.remarks ?? "",
                }));
                downloadXlsx(`pd-clients-${new Date().toISOString().slice(0, 10)}.xlsx`, [
                  { name: "PD Clients", rows },
                ]);
              }}
              className="text-xs font-bold border border-slate-300 hover:border-[#1a3c5e] rounded px-3 py-1.5"
            >
              📥 Bulk Excel
            </button>
          </div>
        </div>
      </div>

      {/* Unified table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="overflow-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-[10px] uppercase text-slate-500 font-bold tracking-wider">
              <tr>
                <th className="text-left px-3 py-3">MFI Loan ID</th>
                <th className="text-left px-3 py-3">Client ID</th>
                <th className="text-left px-3 py-3">IL Loan ID</th>
                <th className="text-left px-3 py-3">Client Name</th>
                <th className="text-left px-3 py-3">Branch</th>
                <th className="text-left px-3 py-3">PD Status</th>
                <th className="text-left px-3 py-3">Submitted</th>
                <th className="text-right px-3 py-3">Applied</th>
                <th className="text-left px-3 py-3">Submitted By</th>
                <th className="text-left px-3 py-3">PD Decision</th>
                <th className="text-left px-3 py-3">HO Verification Status</th>
                <th className="text-left px-3 py-3">Action</th>
              </tr>
            </thead>
            <tbody>
              {clients.isLoading && (
                <tr>
                  <td colSpan={12} className="px-3 py-10 text-center text-slate-400">
                    Loading…
                  </td>
                </tr>
              )}
              {!clients.isLoading && filtered.length === 0 && (
                <tr>
                  <td colSpan={12} className="px-3 py-10 text-center text-slate-400">
                    No clients found · Add clients via Master upload
                  </td>
                </tr>
              )}
              {filtered.map((c) => {
                const a = c.application;
                const isDone = c.pdStatus === "Done" && a;
                return (
                  <tr
                    key={`${c.source}-${c.masterId ?? c.application?.id ?? c.clientId}`}
                    className="border-t border-slate-100 hover:bg-slate-50"
                  >
                    <td className="px-3 py-2 font-mono text-xs text-slate-700">
                      {c.ilClientId || "—"}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs text-slate-700">{c.clientId}</td>
                    <td className="px-3 py-2 font-mono text-xs text-slate-700">
                      {c.loanId || "—"}
                    </td>
                    <td className="px-3 py-2 font-semibold text-slate-800">
                      {c.clientName || "—"}
                    </td>
                    <td className="px-3 py-2 text-slate-600 text-xs">{c.branch || "—"}</td>
                    <td className="px-3 py-2">
                      <PdStatusBadge value={c.pdStatus} />
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-600 whitespace-nowrap">
                      {a ? (
                        <>
                          <div>{new Date(a.submittedAt).toLocaleDateString("en-IN")}</div>
                          <div className="text-[10px] text-slate-400">
                            {new Date(a.submittedAt).toLocaleTimeString("en-IN", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </div>
                        </>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold text-slate-700">
                      {a && a.appliedAmount > 0 ? inr(a.appliedAmount) : "—"}
                    </td>
                    <td className="px-3 py-2 text-slate-700 text-xs">
                      {a ? (
                        <>
                          <div>{a.ownerName}</div>
                          <div className="text-[10px] text-slate-400">{a.ownerBranch}</div>
                        </>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {a ? (
                        <DecisionBadge value={a.decision} />
                      ) : (
                        <span className="text-slate-300 text-xs">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {a ? (
                        <StatusBadge value={a.status} />
                      ) : (
                        <span className="text-slate-300 text-xs">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex gap-1 flex-wrap">
                        <button
                          onClick={async () => {
                            try {
                              let fullData: FullResp | null = null;
                              if (a) {
                                fullData = await apiGet<FullResp>(
                                  `/pd/applications/${a.id}/full`,
                                );
                              }
                              const fname = `pd-${c.clientId || "client"}-${new Date().toISOString().slice(0, 10)}.xlsx`;
                              await downloadPdReportXlsx(
                                fname,
                                {
                                  clientId: c.clientId,
                                  ilClientId: c.ilClientId,
                                  loanId: c.loanId,
                                  clientName: c.clientName,
                                  branch: c.branch,
                                  state: c.state,
                                  uploadedAt: c.uploadedAt,
                                  pdStatus: c.pdStatus,
                                  master: c.master,
                                  application: c.application
                                    ? {
                                        ownerName: c.application.ownerName,
                                        ownerBranch: c.application.ownerBranch,
                                        status: c.application.status,
                                        decision: c.application.decision,
                                        remarks: c.application.remarks,
                                        submittedAt: c.application.submittedAt,
                                        appliedAmount: c.application.appliedAmount,
                                      }
                                    : null,
                                },
                                fullData
                                  ? {
                                      application: fullData.application,
                                      adminOtherLoans: fullData.adminOtherLoans ?? [],
                                    }
                                  : null,
                              );
                            } catch (e) {
                              showToast(
                                e instanceof Error ? e.message : "Download failed",
                                "err",
                              );
                            }
                          }}
                          title="Download Excel"
                          className="text-xs font-bold text-emerald-700 hover:bg-emerald-50 px-2 py-1 rounded border border-emerald-200"
                        >
                          📥 Excel
                        </button>
                        {isDone ? (
                          <>
                            <button
                              onClick={() => openDoneDetail(c)}
                              className="text-xs font-bold text-[#2563a8] hover:bg-blue-50 px-2 py-1 rounded border border-blue-200"
                            >
                              👁 View
                            </button>
                            <button
                              onClick={() =>
                                setStatus.mutate({
                                  id: a!.id,
                                  status: "Approved",
                                  remarks: a!.remarks ?? "",
                                })
                              }
                              disabled={setStatus.isPending}
                              title="Quick Pass"
                              className="text-xs font-bold text-emerald-700 hover:bg-emerald-50 px-2 py-1 rounded border border-emerald-200 disabled:opacity-50"
                            >
                              ✅
                            </button>
                            <button
                              onClick={() =>
                                setStatus.mutate({
                                  id: a!.id,
                                  status: "Rejected",
                                  remarks: a!.remarks ?? "",
                                })
                              }
                              disabled={setStatus.isPending}
                              title="Quick Fail"
                              className="text-xs font-bold text-rose-700 hover:bg-rose-50 px-2 py-1 rounded border border-rose-200 disabled:opacity-50"
                            >
                              ❌
                            </button>
                          </>
                        ) : (
                          <button
                            onClick={() => openPendingDetail(c)}
                            className="text-xs font-bold text-amber-700 hover:bg-amber-50 px-2 py-1 rounded border border-amber-200"
                          >
                            🗂 Master Info
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* PD-Done full detail modal */}
      {detailAppId && (
        <div
          className="fixed inset-0 bg-black/55 z-[1500] grid place-items-center p-4"
          onClick={closeDetail}
        >
          <div
            className="bg-white rounded-2xl max-w-6xl w-full max-h-[92vh] flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-200 flex justify-between items-start gap-3">
              <div>
                <h3 className="text-lg font-bold text-[#1a3c5e]">
                  {detail?.clientName || detail?.clientId || "Loading…"}
                </h3>
                {detail && (
                  <div className="text-xs text-slate-500 mt-0.5">
                    MFI Loan ID: <b className="font-mono">{detail.payload.ilClientId || "—"}</b> · Client
                    ID: <b className="font-mono">{detail.clientId}</b> · By {detail.ownerName} (
                    {detail.ownerBranch}) ·{" "}
                    {new Date(detail.submittedAt).toLocaleString("en-IN")}
                  </div>
                )}
              </div>
              <button
                onClick={closeDetail}
                className="text-2xl leading-none text-slate-400 hover:text-slate-700"
              >
                ✕
              </button>
            </div>

            <div className="border-b border-slate-200">
              <div className="flex flex-wrap gap-1 px-3 py-2">
                {TABS.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setTab(t.id)}
                    className={`px-3 py-1.5 text-xs font-bold rounded-lg whitespace-nowrap ${
                      tab === t.id
                        ? "bg-[#1a3c5e] text-white"
                        : "text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    {t.icon} {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 bg-slate-50">
              {full.isLoading || !detail ? (
                <div className="text-sm text-slate-400 py-12 text-center">Loading…</div>
              ) : (
                <DetailBody tab={tab} app={detail} full={full.data!} />
              )}
            </div>

            {detail && (
              <div className="border-t border-slate-200 px-6 py-4 bg-white">
                <div className="flex flex-col gap-3">
                  <div>
                    <label className="text-[11px] uppercase font-bold text-slate-500 block mb-1">
                      Admin Remarks (for Pass / Fail / Hold)
                    </label>
                    <textarea
                      value={remarks}
                      onChange={(e) => setRemarks(e.target.value)}
                      rows={2}
                      placeholder="Verification notes, reason for decision…"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="flex gap-2 flex-wrap items-center">
                    <span className="text-[11px] uppercase font-bold text-slate-500 mr-2">
                      Update Status:
                    </span>
                    {[
                      {
                        s: "Approved",
                        cls: "bg-emerald-600 hover:bg-emerald-700 text-white",
                        label: "✅ Pass / Approve",
                      },
                      {
                        s: "Rejected",
                        cls: "bg-rose-600 hover:bg-rose-700 text-white",
                        label: "❌ Fail / Reject",
                      },
                      {
                        s: "On Hold",
                        cls: "bg-purple-600 hover:bg-purple-700 text-white",
                        label: "⏸ On Hold",
                      },
                      {
                        s: "Pending",
                        cls: "bg-amber-500 hover:bg-amber-600 text-white",
                        label: "↩ Pending",
                      },
                    ].map(({ s, cls, label }) => (
                      <button
                        key={s}
                        onClick={() =>
                          setStatus.mutate(
                            { id: detail.id, status: s, remarks },
                            { onSuccess: () => closeDetail() },
                          )
                        }
                        disabled={setStatus.isPending}
                        className={`px-3 py-1.5 text-xs font-bold rounded ${cls} disabled:opacity-60 ${
                          detail.status === s ? "ring-2 ring-offset-1 ring-slate-700" : ""
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                    <button
                      onClick={() => {
                        const r = (remarks ?? "").trim();
                        if (!r) {
                          showToast(
                            "Admin remarks are required to send back — let the user know what needs to change.",
                            "err",
                          );
                          return;
                        }
                        if (!confirm("Send this application back to the user for editing?")) return;
                        returnToUser.mutate(
                          { id: detail.id, remarks: r },
                          { onSuccess: () => closeDetail() },
                        );
                      }}
                      disabled={returnToUser.isPending}
                      className={`px-3 py-1.5 text-xs font-bold rounded bg-orange-600 hover:bg-orange-700 text-white disabled:opacity-60 ${
                        detail.status === "Returned"
                          ? "ring-2 ring-offset-1 ring-slate-700"
                          : ""
                      }`}
                      title="Send the application back to the user with your remarks so they can edit and resubmit"
                    >
                      ↩️ Send Back to User
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* PD-Pending master-info modal */}
      {isPendingModal && pendingDetail && (
        <div
          className="fixed inset-0 bg-black/55 z-[1500] grid place-items-center p-4"
          onClick={closeDetail}
        >
          <div
            className="bg-white rounded-2xl max-w-3xl w-full max-h-[92vh] flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-200 flex justify-between items-start gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-bold text-[#1a3c5e]">
                    {pendingDetail.clientName || pendingDetail.clientId}
                  </h3>
                  <PdStatusBadge value="Pending" />
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  MFI Loan ID: <b className="font-mono">{pendingDetail.ilClientId || "—"}</b> · Client ID:{" "}
                  <b className="font-mono">{pendingDetail.clientId}</b> ·{" "}
                  {pendingDetail.branch || "no branch"}
                </div>
                <div className="text-[11px] text-amber-700 mt-1">
                  ⏳ User has not submitted the PD form yet. Showing master roster info.
                </div>
              </div>
              <button
                onClick={closeDetail}
                className="text-2xl leading-none text-slate-400 hover:text-slate-700"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6 bg-slate-50">
              {pendingDetail.master ? (
                <KeyValueGrid obj={pendingDetail.master} />
              ) : (
                <div className="text-sm text-slate-400">No data found in master roster.</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ----------------------------- Sub-components ---------------------------- */

function StatCard({
  label,
  value,
  hint,
  gradient,
}: {
  label: string;
  value: number;
  hint: string;
  gradient: string;
}) {
  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-4 relative overflow-hidden">
      <div
        className={`absolute -right-6 -top-6 w-20 h-20 rounded-full bg-gradient-to-br ${gradient} opacity-10`}
      />
      <div
        className={`text-3xl font-extrabold bg-gradient-to-r ${gradient} bg-clip-text text-transparent`}
      >
        {value.toLocaleString("en-IN")}
      </div>
      <div className="text-xs uppercase tracking-wider text-slate-500 mt-1 font-bold">
        {label}
      </div>
      <div className="text-[10px] text-slate-400 mt-0.5">{hint}</div>
    </div>
  );
}

function PdStatusBadge({ value }: { value: "Pending" | "Done" }) {
  if (value === "Done")
    return (
      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-blue-100 text-blue-700">
        🗸 PD Done
      </span>
    );
  return (
    <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-700">
      ⏳ PD Pending
    </span>
  );
}

function StatusBadge({ value }: { value: string }) {
  const cls =
    value === "Approved"
      ? "bg-emerald-100 text-emerald-700"
      : value === "Rejected"
      ? "bg-rose-100 text-rose-700"
      : value === "On Hold"
      ? "bg-purple-100 text-purple-700"
      : "bg-amber-100 text-amber-700";
  return (
    <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${cls}`}>
      {value}
    </span>
  );
}

function DecisionBadge({ value }: { value?: string }) {
  if (value === "Pass")
    return (
      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">
        Pass
      </span>
    );
  if (value === "Fail")
    return (
      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">
        Fail
      </span>
    );
  return (
    <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
      —
    </span>
  );
}

function DetailBody({
  tab,
  app,
}: {
  tab: DetailTab;
  app: PdApplication;
  full: FullResp;
}) {
  const p = app.payload;
  if (tab === "applicant") return <ApplicantTab p={p} />;
  if (tab === "coapplicant") return <CoApplicantTab p={p} />;
  if (tab === "family") return <FamilyTab p={p} />;
  if (tab === "bank") return <BankTab p={p} />;
  if (tab === "otherloans") return <OtherLoansTab p={p} />;
  if (tab === "eligibility") return <EligibilityTab p={p} />;
  if (tab === "reference") return <ReferenceTab p={p} />;
  if (tab === "casestudy") return <CaseStudyTab p={p} />;
  if (tab === "photos") return <PhotosTab app={app} />;
  if (tab === "empdetails") return <EmpTab p={p} />;
  return null;
}

/* ======================== Detail Tab Bodies ======================== */

function ApplicantTab({ p }: { p: PdPayload }) {
  return (
    <TableSection
      title="👤 Applicant Details"
      rows={[
        ["Client ID (IL)", p.clientId],
        ["MFI Loan ID", p.ilClientId],
        ["Loan ID (IL)", p.loanId],
        ["Full Name", p.name],
        ["Father / Husband Name", p.fatherName],
        ["Date of Birth", p.dob],
        ["Age", p.age],
        ["Gender", p.gender],
        ["Marital Status", p.marital],
        ["Mobile No.", p.mobile],
        ["Alternate Mobile", p.altMobile],
        ["Contact Nos (master)", p.contactNos],
        ["Current Address", p.address],
        ["Permanent Address", p.permAddress],
        ["State", p.state],
        ["PIN", p.pin],
        ["Residence Stability", p.residenceStability],
        ["Branch", p.branch],
        ["Occupation", p.occupation],
        ["Distance from Branch (km)", p.distanceFromBranch],
        ["Designation", p.designation],
        ["PD Done By", p.pdDoneBy],
        ["Emp. ID", p.empId],
      ]}
    />
  );
}

function CoApplicantTab({ p }: { p: PdPayload }) {
  return (
    <TableSection
      title="👥 Co-applicant Details"
      rows={[
        ["Co-applicant Name", p.caName],
        ["Relation", p.caRelation],
        ["Date of Birth", p.caDob],
        ["Age", p.caAge],
        ["Gender", p.caGender],
        ["Mobile No.", p.caMobile],
        ["Occupation", p.caOccupation],
      ]}
    />
  );
}

function FamilyTab({ p }: { p: PdPayload }) {
  const rows = p.family.filter((f) => f.name || f.relation || f.age);
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between">
        <h4 className="font-bold text-slate-800">🏠 Family Members</h4>
        <span className="text-[11px] text-slate-500">Total: {rows.length}</span>
      </div>
      {rows.length === 0 ? (
        <EmptyNote text="No family members listed." />
      ) : (
        <DataTable
          columns={["#", "Name", "Relation", "Age", "Gender", "Occupation"]}
          rows={rows.map((f, i) => [
            String(i + 1),
            f.name || "—",
            f.relation || "—",
            f.age || "—",
            f.gender || "—",
            f.occupation || "—",
          ])}
        />
      )}
    </div>
  );
}

function BankTab({ p }: { p: PdPayload }) {
  const banks = [
    { idx: 1, name: p.bk1Name, acc: p.bk1AccNo, type: p.bk1Type, holder: p.bk1Holder, ifsc: p.bk1Ifsc, abb: p.bk1Abb },
    { idx: 2, name: p.bk2Name, acc: p.bk2AccNo, type: p.bk2Type, holder: p.bk2Holder, ifsc: p.bk2Ifsc, abb: p.bk2Abb },
  ].filter((b) => b.name || b.acc || b.holder || b.ifsc);
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between">
        <h4 className="font-bold text-slate-800">🏦 Bank Accounts</h4>
        <span className="text-[11px] text-slate-500">Total: {banks.length}</span>
      </div>
      {banks.length === 0 ? (
        <EmptyNote text="No bank accounts entered." />
      ) : (
        <DataTable
          columns={["#", "Bank Name", "Account No.", "Type", "Holder", "IFSC", "Abbreviation"]}
          rows={banks.map((b) => [
            String(b.idx),
            b.name || "—",
            b.acc || "—",
            b.type || "—",
            b.holder || "—",
            b.ifsc || "—",
            b.abb || "—",
          ])}
        />
      )}
    </div>
  );
}

function OtherLoansTab({ p }: { p: PdPayload }) {
  const rows = p.otherLoans.filter(
    (l) => l.bank || l.accountStatus || l.loanAmount || l.outstanding,
  );
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between">
        <h4 className="font-bold text-slate-800">📑 Other Loans (User Entry)</h4>
        <span className="text-[11px] text-slate-500">Total: {rows.length}</span>
      </div>
      {rows.length === 0 ? (
        <EmptyNote text="No other loans listed." />
      ) : (
        <DataTable
          columns={[
            "#",
            "Bank / MFI / NBFC",
            "Account Status",
            "Loan Amount",
            "Outstanding",
            "EMI",
            "Tenure Left",
            "Loan Category",
            "Male/Female",
          ]}
          rows={rows.map((l, i) => [
            String(i + 1),
            l.bank || "—",
            l.accountStatus || "—",
            l.loanAmount || "—",
            l.outstanding || "—",
            l.emi || "—",
            l.tenureLeft || "—",
            l.loanCategory || "—",
            l.gender || "—",
          ])}
        />
      )}
    </div>
  );
}

function EligibilityTab({ p }: { p: PdPayload }) {
  const r = calcEligibility(p);
  return (
    <div className="space-y-4">
      <TableSection
        title="💼 Business Income"
        rows={[
          ["Business Turnover (monthly)", p.ei_turnover],
          ["Margin %", p.ei_margin],
          ["Business Expense", p.ei_bizexp],
          ["→ Net Business Income", inr(r.bizNet)],
        ]}
      />
      <TableSection
        title="🐄 Milk Income"
        rows={[
          ["Cows", p.ei_cows],
          ["Buffalo", p.ei_buffalo],
          ["Cow Milk (L/day per cow)", p.ei_cow_milk],
          ["Buffalo Milk (L/day per buffalo)", p.ei_buf_milk],
          ["Cow Milk Rate (₹/L)", p.ei_cow_rate],
          ["Buffalo Milk Rate (₹/L)", p.ei_buf_rate],
          ["Feed Cost (monthly)", p.ei_feedcost],
          ["→ Net Milk Income", inr(r.milkNet)],
        ]}
      />
      <TableSection
        title="🌾 Other Income & Expenses"
        rows={[
          ["Agri Income (monthly)", p.ei_agri_monthly],
          ["Other Income Source", p.ei_other_name],
          ["Other Income (monthly)", p.ei_other_income],
          ["Household Expense (monthly)", p.ei_hh_exp],
        ]}
      />
      <TableSection
        title="💰 Loan Request"
        rows={[
          ["Applied Amount", p.ei_applied],
          ["Tenure (months)", p.ei_tenure],
          ["ROI %", p.ei_roi],
        ]}
      />
      <div className="border-2 border-emerald-300 rounded-xl overflow-hidden bg-white">
        <div className="px-3 py-2 bg-emerald-50 text-xs uppercase font-bold text-emerald-800 border-b border-emerald-200">
          ✅ Step-by-Step Calculation Result
        </div>
        <table className="w-full text-sm">
          <tbody>
            <CalcRow n="①" label="Total Income" value={inr(r.totalIncome)} />
            <CalcRow n="②" label="Total Expenses (Household)" value={inr(r.totalExpense)} />
            <CalcRow
              n="③"
              label="Net Monthly Income"
              value={inr(r.netDisposable)}
              highlight="green"
            />
            <CalcRow n="④" label="Existing EMI Obligation" value={inr(r.emiObligation)} />
            <CalcRow n="⑤" label="Max EMI Capacity (50% of Net)" value={inr(r.maxEmiCapacity)} />
            <CalcRow n="⑥" label="Available EMI for New Loan" value={inr(r.availableEmi)} />
            <CalcRow n="⑦" label="Proposed EMI" value={inr(r.newEmi)} />
            <CalcRow n="⑧" label="FOIR %" value={`${r.foir.toFixed(1)}%`} />
            <CalcRow
              n="⑨"
              label="Total Obligation after New Loan"
              value={inr(r.totalObligationAfterNew)}
              highlight="amber"
            />
            <tr className="border-t-2 border-slate-300">
              <td colSpan={2} className="px-3 py-2 font-bold text-slate-700">
                Final Decision
              </td>
              <td className="px-3 py-2">
                <span
                  className={
                    "text-xs font-bold px-2 py-1 rounded " +
                    (r.decision === "Eligible"
                      ? "bg-emerald-100 text-emerald-800"
                      : r.decision === "Borderline"
                        ? "bg-amber-100 text-amber-800"
                        : r.decision === "Not Eligible"
                          ? "bg-rose-100 text-rose-800"
                          : "bg-slate-100 text-slate-600")
                  }
                >
                  {r.decision}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CalcRow({
  n,
  label,
  value,
  highlight,
}: {
  n: string;
  label: string;
  value: string;
  highlight?: "green" | "amber";
}) {
  const bg =
    highlight === "green"
      ? "bg-emerald-50"
      : highlight === "amber"
        ? "bg-amber-50"
        : "";
  return (
    <tr className={"border-t border-slate-100 " + bg}>
      <td className="px-3 py-2 text-slate-500 font-mono w-12">{n}</td>
      <td className="px-3 py-2 text-slate-700 font-semibold">{label}</td>
      <td className="px-3 py-2 text-slate-900 font-bold text-right tabular-nums">{value}</td>
    </tr>
  );
}

function ReferenceTab({ p }: { p: PdPayload }) {
  const refs = [
    { idx: 1, name: p.ref1Name, rel: p.ref1Relation, mobile: p.ref1Mobile, addr: p.ref1Address, ver: p.ref1Verified },
    { idx: 2, name: p.ref2Name, rel: p.ref2Relation, mobile: p.ref2Mobile, addr: p.ref2Address, ver: p.ref2Verified },
  ].filter((r) => r.name || r.rel || r.mobile);
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between">
        <h4 className="font-bold text-slate-800">📞 Reference Check</h4>
        <span className="text-[11px] text-slate-500">Total: {refs.length}</span>
      </div>
      {refs.length === 0 ? (
        <EmptyNote text="No references entered." />
      ) : (
        <DataTable
          columns={["#", "Name", "Relation", "Mobile", "Address", "Verified?"]}
          rows={refs.map((r) => [
            String(r.idx),
            r.name || "—",
            r.rel || "—",
            r.mobile || "—",
            r.addr || "—",
            r.ver || "—",
          ])}
        />
      )}
    </div>
  );
}

function CaseStudyTab({ p }: { p: PdPayload }) {
  return (
    <div className="space-y-4">
      <TableSection
        title="📝 PD Decision"
        rows={[
          ["PD Decision", p.decision || "—"],
          ["Decision Remark", p.decisionRemark || "—"],
        ]}
      />
      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="px-3 py-2 bg-slate-50 text-xs uppercase font-bold text-slate-700 border-b border-slate-200">
          Case Study (Field Note)
        </div>
        <pre className="whitespace-pre-wrap text-sm text-slate-800 p-3 max-h-[40vh] overflow-auto m-0 font-sans">
          {p.caseStudy || "No case study written."}
        </pre>
      </div>
    </div>
  );
}

function PhotosTab({ app }: { app: PdApplication }) {
  const [zoom, setZoom] = useState<string | null>(null);
  if (!app.photos || app.photos.length === 0) {
    return <div className="text-sm text-slate-400">No photos uploaded.</div>;
  }
  return (
    <>
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
        {app.photos.map((p, i) => (
          <button
            key={i}
            onClick={() => setZoom(p.data)}
            className="block text-left bg-white border border-slate-200 rounded-lg overflow-hidden hover:border-[#1a3c5e]"
          >
            <img src={p.data} alt={p.label} className="w-full h-32 object-cover" />
            <div className="px-2 py-1.5 text-xs font-semibold text-slate-700 truncate">
              {p.label || `Photo ${i + 1}`}
            </div>
          </button>
        ))}
      </div>
      {zoom && (
        <div
          className="fixed inset-0 bg-black/85 z-[1600] grid place-items-center p-4"
          onClick={() => setZoom(null)}
        >
          <img src={zoom} alt="" className="max-w-full max-h-[90vh] object-contain" />
        </div>
      )}
    </>
  );
}

function EmpTab({ p }: { p: PdPayload }) {
  return (
    <TableSection
      title="🪪 Field PD Officer"
      rows={[
        ["Name", p.emp_name],
        ["Employee Code", p.emp_code],
        ["Designation", p.emp_designation],
        ["Branch", p.emp_branch],
        ["Date", p.emp_date],
      ]}
    />
  );
}

/* ---------------- Reusable table widgets ---------------- */

function TableSection({
  title,
  rows,
}: {
  title: string;
  rows: Array<[string, React.ReactNode]>;
}) {
  return (
    <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
      <div className="px-3 py-2 bg-slate-50 text-xs uppercase font-bold text-slate-700 border-b border-slate-200">
        {title}
      </div>
      <table className="w-full text-sm">
        <tbody>
          {rows.map(([k, v], i) => {
            const display =
              v == null || v === "" || (typeof v === "string" && v.trim() === "") ? (
                <span className="text-slate-400">—</span>
              ) : (
                v
              );
            return (
              <tr key={i} className={i % 2 ? "bg-slate-50/50" : ""}>
                <td className="px-3 py-2 text-slate-600 font-semibold align-top border-r border-slate-100 w-1/3">
                  {k}
                </td>
                <td className="px-3 py-2 text-slate-800 break-words whitespace-pre-wrap">
                  {display}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function EmptyNote({ text }: { text: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-6 text-sm text-slate-500 text-center">
      {text}
    </div>
  );
}

/* ---------------- Building blocks ---------------- */

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
      <div className="px-3 py-2 bg-slate-50 text-[11px] uppercase font-bold text-slate-600 border-b border-slate-200">
        {title}
      </div>
      <div className="p-3 grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-3">{children}</div>
    </div>
  );
}

function Field({
  label,
  value,
  wide,
}: {
  label: string;
  value?: React.ReactNode;
  wide?: boolean;
}) {
  const v = value == null || value === "" ? "—" : value;
  return (
    <div className={wide ? "md:col-span-2" : ""}>
      <div className="text-[10px] uppercase font-bold text-slate-500">{label}</div>
      <div className="text-sm text-slate-800 break-words whitespace-pre-wrap">{v}</div>
    </div>
  );
}

function DataTable({ columns, rows }: { columns: string[]; rows: string[][] }) {
  return (
    <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
      <div className="overflow-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-[10px] uppercase text-slate-500 font-bold">
            <tr>
              {columns.map((c) => (
                <th key={c} className="text-left px-3 py-2">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-slate-100">
                {r.map((cell, j) => (
                  <td key={j} className="px-3 py-2 text-slate-700">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function KeyValueGrid({ obj }: { obj: Record<string, unknown> }) {
  const entries = Object.entries(obj).filter(
    ([k, v]) => v != null && String(v) !== "" && k !== "id",
  );
  if (entries.length === 0)
    return <div className="text-sm text-slate-400 p-4">No data.</div>;
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-3 p-3 bg-white">
      {entries.map(([k, v]) => (
        <div key={k}>
          <div className="text-[10px] uppercase font-bold text-slate-500">{k}</div>
          <div className="text-sm text-slate-800 break-words whitespace-pre-wrap">
            {String(v)}
          </div>
        </div>
      ))}
    </div>
  );
}
