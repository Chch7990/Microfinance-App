import type { PdApplication, PdPayload } from "./types";
import { downloadXlsx } from "../../lib/csv";

export type DashboardClientLite = {
  clientId: string; ilClientId: string; loanId: string; clientName: string;
  branch: string; state: string; uploadedAt: number; pdStatus: "Pending" | "Done";
  master: Record<string, unknown> | null;
  application: { ownerName: string; ownerBranch: string; status: string; decision: string; remarks: string; submittedAt: number; appliedAmount: number } | null;
};
export type FullPdData = { application: PdApplication; adminOtherLoans: Record<string, unknown>[] };

export async function downloadPdReportXlsx(filename: string, client: DashboardClientLite, full: FullPdData | null): Promise<void> {
  const rows: Record<string, unknown>[] = [
    { Field: "PD APPLICATION REPORT", Value: client.clientName || client.clientId },
    { Field: "MFI Client ID", Value: client.ilClientId },
    { Field: "Client ID", Value: client.clientId },
    { Field: "IL Loan ID", Value: client.loanId },
    { Field: "Client Name", Value: client.clientName },
    { Field: "Branch", Value: client.branch },
    { Field: "State", Value: client.state },
    { Field: "PD Status", Value: client.pdStatus },
    { Field: "Submitted By", Value: client.application?.ownerName ?? "" },
    { Field: "PD Decision", Value: client.application?.decision ?? "" },
    { Field: "HO Verification Status", Value: client.application?.status ?? "" },
    { Field: "Admin Remarks", Value: client.application?.remarks ?? "" },
  ];
  for (const [key, value] of Object.entries(client.master ?? {})) rows.push({ Field: `Master: ${key}`, Value: value });
  if (full?.application?.payload) {
    const payload = full.application.payload as PdPayload;
    for (const [key, value] of Object.entries(payload)) {
      if (typeof value !== "object") rows.push({ Field: key, Value: value });
    }
  }
  downloadXlsx(filename, [{ name: "PD Application", rows, columns: ["Field", "Value"] }]);
}