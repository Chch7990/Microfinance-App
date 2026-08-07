import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost } from "../../lib/api";
import { parseTabularFile, downloadCsv, TABULAR_FILE_ACCEPT } from "../../lib/csv";
import { showToast } from "../../components/Toast";

type Row = { id: number; clientId: string; [k: string]: unknown };

export default function PdOtherLoansUpload() {
  const qc = useQueryClient();
  const [rows, setRows] = useState<Record<string, string>[]>([]);

  const list = useQuery({
    queryKey: ["pd", "other-loans"],
    queryFn: () => apiGet<Row[]>("/pd/other-loans"),
  });

  const mut = useMutation({
    mutationFn: (body: { rows: Record<string, string>[] }) =>
      apiPost<{ ok: boolean; count: number }>("/pd/other-loans/bulk", body),
    onSuccess: (j) => {
      showToast(`Other loans updated · ${j.count} rows`, "ok");
      setRows([]);
      qc.invalidateQueries({ queryKey: ["pd"] });
    },
    onError: (e: Error) => showToast(e.message, "err"),
  });

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      const parsed = await parseTabularFile(f);
      if (parsed.length === 0) {
        showToast("No rows", "err");
        return;
      }
      setRows(parsed);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to read file", "err");
    }
  }

  function downloadTemplate() {
    downloadCsv(
      "pd-other-loans-template.csv",
      [
        {
          "Final Client id ID": "96951",
          "Bank / MFI / NBFC": "Annapurna Finance Private Limited",
          "Account Status": "Current Account",
          "Loan Amount": "30000",
          Outstanding: "26803",
          EMI: "1600",
          "Tenure Left": "",
          "Loan Category": "Individual",
          "Male/Female": "Female",
          Ownershiptype: "Owned",
        },
      ],
      [
        "Final Client id ID",
        "Bank / MFI / NBFC",
        "Account Status",
        "Loan Amount",
        "Outstanding",
        "EMI",
        "Tenure Left",
        "Loan Category",
        "Male/Female",
        "Ownershiptype",
      ],
    );
  }

  const headers = rows[0] ? Object.keys(rows[0]) : [];
  const allRows = list.data ?? [];

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      <div>
        <h1 className="text-xl font-extrabold text-slate-800">📑 Other Loans Upload</h1>
        <p className="text-sm text-slate-500">Bulk upload existing loans from Bureau / NBFC / Bank</p>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-5">
        <div className="flex items-start gap-3 mb-3">
          <button
            onClick={downloadTemplate}
            className="text-xs font-bold border border-slate-300 hover:border-[#1a3c5e] rounded px-3 py-2"
          >
            📄 Download Template
          </button>
        </div>
        <input
          type="file"
          accept={TABULAR_FILE_ACCEPT}
          onChange={onFile}
          className="block w-full text-xs file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-[#1a3c5e] file:text-white"
        />
      </div>

      {rows.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <div className="font-bold text-slate-800">Preview ({rows.length} rows)</div>
              <div className="text-xs text-slate-500">{headers.join(", ")}</div>
            </div>
            <div className="flex gap-2">
              <button onClick={() => setRows([])} className="px-3 py-1.5 text-xs font-bold border border-slate-300 rounded">Cancel</button>
              <button
                onClick={() => mut.mutate({ rows })}
                disabled={mut.isPending}
                className="px-3 py-1.5 text-xs font-bold bg-[#1a3c5e] text-white rounded disabled:opacity-60"
              >
                {mut.isPending ? "Uploading…" : `✅ Upload ${rows.length} rows`}
              </button>
            </div>
          </div>
          <div className="overflow-auto max-h-72 border border-slate-200 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase text-slate-500 sticky top-0">
                <tr>
                  {headers.map((h) => (
                    <th key={h} className="text-left px-2 py-1.5 whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 30).map((r, i) => (
                  <tr key={i} className="border-t border-slate-100">
                    {headers.map((h) => (
                      <td key={h} className="px-2 py-1 whitespace-nowrap">{r[h]}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 p-5">
        <div className="font-bold text-slate-800 mb-2">Existing Other-Loan Records ({allRows.length})</div>
        <div className="overflow-auto max-h-96 border border-slate-200 rounded-lg">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-[10px] uppercase text-slate-500 sticky top-0">
              <tr>
                <th className="text-left px-2 py-1.5">Client ID</th>
                <th className="text-left px-2 py-1.5">Bank / MFI / NBFC</th>
                <th className="text-left px-2 py-1.5">Account Status</th>
                <th className="text-right px-2 py-1.5">Loan Amount</th>
                <th className="text-right px-2 py-1.5">Outstanding</th>
                <th className="text-right px-2 py-1.5">EMI</th>
                <th className="text-right px-2 py-1.5">Tenure Left</th>
                <th className="text-left px-2 py-1.5">Loan Category</th>
                <th className="text-left px-2 py-1.5">Male/Female</th>
                <th className="text-left px-2 py-1.5">Ownership Type</th>
              </tr>
            </thead>
            <tbody>
              {allRows.slice(0, 200).map((r) => (
                <tr key={r.id} className="border-t border-slate-100">
                  <td className="px-2 py-1.5 font-mono">{r.clientId}</td>
                  <td className="px-2 py-1.5">{String(r["Bank / MFI / NBFC"] ?? "")}</td>
                  <td className="px-2 py-1.5">{String(r["Account Status"] ?? "")}</td>
                  <td className="px-2 py-1.5 text-right">{String(r["Loan Amount"] ?? "")}</td>
                  <td className="px-2 py-1.5 text-right">{String(r["Outstanding"] ?? "")}</td>
                  <td className="px-2 py-1.5 text-right">{String(r["EMI"] ?? "")}</td>
                  <td className="px-2 py-1.5 text-right">{String(r["Tenure Left"] ?? "")}</td>
                  <td className="px-2 py-1.5">{String(r["Loan Category"] ?? "")}</td>
                  <td className="px-2 py-1.5">{String(r["Male/Female"] ?? "")}</td>
                  <td className="px-2 py-1.5">{String(r["Ownershiptype"] ?? "")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
