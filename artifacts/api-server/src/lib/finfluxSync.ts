import { logger } from "./logger";
import { parseCsv } from "./csvParse";
import { upsertMasterClients } from "./pdMasterClients";
import { upsertOtherLoans } from "./pdOtherLoans";

// ---- Config (env-driven; see .env.example) --------------------------------

const BASE_URL = process.env.DLM_BASE_URL as string;
const AUTHORIZATION = process.env.DLM_AUTH_KEY as string;

const MASTER_CLIENTS_REPORT_NAME = "PD_Report_Individual_Loan";
const OTHER_LOANS_REPORT_NAME = "Credit_Underwriting";

const POLL_INTERVAL_MS = 60_000; // 1 minute
const MAX_POLL_ATTEMPTS = 5;
const GENERATED_STATUS_CODE = "reportRequestStatus.generated";

function finfluxHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    authorization: AUTHORIZATION,
    ...extra,
  };
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---- Last-run status (in-memory, surfaced via /pd/master-clients/sync-status
// and /pd/other-loans/sync-status) -------------------------------------------

export type SyncStatus = {
  state: "idle" | "running" | "success" | "error";
  startedAt: number | null;
  finishedAt: number | null;
  resourceId: number | null;
  attempts: number;
  message: string;
  result: { count: number; inserted: number; skipped: number } | null;
};

function freshStatus(): SyncStatus {
  return {
    state: "idle",
    startedAt: null,
    finishedAt: null,
    resourceId: null,
    attempts: 0,
    message: "Not run yet",
    result: null,
  };
}

let lastMasterClientsStatus: SyncStatus = freshStatus();
let lastOtherLoansStatus: SyncStatus = freshStatus();

export function getLastSyncStatus(): SyncStatus {
  return lastMasterClientsStatus;
}

export function getLastOtherLoansSyncStatus(): SyncStatus {
  return lastOtherLoansStatus;
}

// ---- Finflux API calls ------------------------------------------------------

type AdvancedReportListItem = {
  id: number;
  reportName: string;
  status: { id: number; code: string; value: string };
  fileLocationId?: number;
};

async function triggerReport(reportName: string): Promise<number> {
  const date = todayIso();
  const res = await fetch(`${BASE_URL}/advancedreports`, {
    method: "POST",
    headers: finfluxHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({
      displayParams: {},
      reportParams: {
        R_startDate: date,
        R_endDate: date,
        "output-type": "CSV",
        "output-data-separator": ",",
      },
      reportName,
    }),
  });
  if (!res.ok) {
    throw new Error(`Trigger report failed: HTTP ${res.status} ${await res.text()}`);
  }
  const j = (await res.json()) as { resourceId: number };
  if (!j?.resourceId) throw new Error("Trigger report response missing resourceId");
  return j.resourceId;
}

async function fetchReportStatus(resourceId: number): Promise<AdvancedReportListItem | undefined> {
  const res = await fetch(`${BASE_URL}/advancedreports`, {
    method: "GET",
    headers: finfluxHeaders(),
  });
  if (!res.ok) {
    throw new Error(`Fetch report list failed: HTTP ${res.status} ${await res.text()}`);
  }
  const list = (await res.json()) as AdvancedReportListItem[];
  return list.find((r) => r.id === resourceId);
}

async function fetchFileDownloadPath(fileLocationId: number): Promise<string> {
  const res = await fetch(`${BASE_URL}/files/${fileLocationId}`, {
    method: "GET",
    headers: finfluxHeaders(),
  });
  if (!res.ok) {
    throw new Error(`Fetch file metadata failed: HTTP ${res.status} ${await res.text()}`);
  }
  const j = (await res.json()) as { locationPath: string };
  if (!j?.locationPath) throw new Error("File metadata response missing locationPath");
  return j.locationPath;
}

async function downloadCsvFile(locationPath: string): Promise<string> {
  const res = await fetch(`${BASE_URL}/${locationPath}`, {
    method: "GET",
    headers: finfluxHeaders(),
  });
  if (!res.ok) {
    throw new Error(`Download CSV failed: HTTP ${res.status} ${await res.text()}`);
  }
  return res.text();
}

// ---- Shared trigger/poll/download pipeline ----------------------------------

/**
 * Triggers a Finflux advanced report, polls (every 1 min, up to 5 attempts)
 * until it's generated, then downloads & returns the resulting CSV text.
 * `status` is mutated in place so callers can surface progress.
 */
async function runReportPipeline(reportName: string, status: SyncStatus): Promise<string> {
  const resourceId = await triggerReport(reportName);
  status.resourceId = resourceId;
  logger.info({ reportName, resourceId }, "Finflux sync: report triggered");

  let fileLocationId: number | undefined;
  for (let attempt = 1; attempt <= MAX_POLL_ATTEMPTS; attempt++) {
    status.attempts = attempt;
    await sleep(POLL_INTERVAL_MS);

    const item = await fetchReportStatus(resourceId);
    if (!item) {
      logger.warn({ reportName, resourceId, attempt }, "Finflux sync: resourceId not found in report list yet");
      continue;
    }
    logger.info({ reportName, resourceId, attempt, status: item.status?.code }, "Finflux sync: polled status");

    if (item.status?.code === GENERATED_STATUS_CODE) {
      fileLocationId = item.fileLocationId;
      break;
    }
  }

  if (!fileLocationId) {
    throw new Error(
      `Report "${reportName}" not generated after ${MAX_POLL_ATTEMPTS} attempts (resourceId=${resourceId})`,
    );
  }

  const locationPath = await fetchFileDownloadPath(fileLocationId);
  return downloadCsvFile(locationPath);
}

// ---- Orchestration -----------------------------------------------------------

/**
 * Triggers the IL Client Sourcing report on Finflux, polls (every 1 min, up
 * to 5 attempts) until it's generated, downloads the resulting CSV, and
 * upserts it into Master Clients (existing rows for the same Client ID are
 * replaced; other rows are left untouched).
 */
export async function runFinfluxMasterClientsSync(): Promise<boolean> {
  lastMasterClientsStatus = {
    ...freshStatus(),
    state: "running",
    startedAt: Date.now(),
    message: "Triggering report…",
  };
  logger.info("Finflux sync: master clients — starting");

  try {
    const csvText = await runReportPipeline(MASTER_CLIENTS_REPORT_NAME, lastMasterClientsStatus);
    const rows = parseCsv(csvText);
    logger.info({ rowCount: rows.length }, "Finflux sync: master clients — CSV downloaded & parsed");

    const result = await upsertMasterClients(rows);
    if (!result.ok) {
      throw new Error(result.error);
    }

    lastMasterClientsStatus = {
      ...lastMasterClientsStatus,
      state: "success",
      finishedAt: Date.now(),
      message: `Synced ${result.inserted} rows (skipped ${result.skipped})`,
      result: { count: result.count, inserted: result.inserted, skipped: result.skipped },
    };
    logger.info(lastMasterClientsStatus, "Finflux sync: master clients — success");
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    lastMasterClientsStatus = {
      ...lastMasterClientsStatus,
      state: "error",
      finishedAt: Date.now(),
      message,
    };
    logger.error({ err }, "Finflux sync: master clients — failed");
    return false;
  }
}

/**
 * Triggers the Credit Underwriting (other loans) report on Finflux, polls
 * (every 1 min, up to 5 attempts) until it's generated, downloads the
 * resulting CSV, and upserts it into Other Loans (existing rows for the
 * same Client ID are replaced; other rows are left untouched).
 */
export async function runFinfluxOtherLoansSync(): Promise<boolean> {
  lastOtherLoansStatus = {
    ...freshStatus(),
    state: "running",
    startedAt: Date.now(),
    message: "Triggering report…",
  };
  logger.info("Finflux sync: other loans — starting");

  try {
    const csvText = await runReportPipeline(OTHER_LOANS_REPORT_NAME, lastOtherLoansStatus);
    const rows = parseCsv(csvText);
    logger.info({ rowCount: rows.length }, "Finflux sync: other loans — CSV downloaded & parsed");

    const result = await upsertOtherLoans(rows);
    if (!result.ok) {
      throw new Error(result.error);
    }

    lastOtherLoansStatus = {
      ...lastOtherLoansStatus,
      state: "success",
      finishedAt: Date.now(),
      message: `Synced ${result.inserted} rows (skipped ${result.skipped})`,
      result: { count: result.count, inserted: result.inserted, skipped: result.skipped },
    };
    logger.info(lastOtherLoansStatus, "Finflux sync: other loans — success");
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    lastOtherLoansStatus = {
      ...lastOtherLoansStatus,
      state: "error",
      finishedAt: Date.now(),
      message,
    };
    logger.error({ err }, "Finflux sync: other loans — failed");
    return false;
  }
}

/**
 * Runs the full PD sync pipeline: Master Clients first, then — only once
 * that has finished updating the master clients table — the Credit
 * Underwriting (Other Loans) report.
 */
export async function runFinfluxFullSync(): Promise<void> {
  const masterOk = await runFinfluxMasterClientsSync();
  if (!masterOk) {
    logger.warn("Finflux sync: skipping other-loans report — master clients sync did not succeed");
    return;
  }
  await runFinfluxOtherLoansSync();
}
