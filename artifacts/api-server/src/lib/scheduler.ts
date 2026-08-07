import cron from "node-cron";
import { logger } from "./logger";
import { getLastSyncStatus, getLastOtherLoansSyncStatus, runFinfluxFullSync } from "./finfluxSync";

// Runs at :00, :15, :30, :45 past every hour — matches the requested
// "every 15 minutes at fixed clock times" schedule.
const CRON_EXPRESSION = "0,15,30,45 * * * *";

export function startScheduler(): void {
  cron.schedule(CRON_EXPRESSION, () => {
    if (getLastSyncStatus().state === "running" || getLastOtherLoansSyncStatus().state === "running") {
      logger.warn("Finflux sync: previous run still in progress, skipping this tick");
      return;
    }
    // Master Clients report first; the Credit Underwriting (Other Loans)
    // report only runs once that has finished updating the master clients
    // table (see runFinfluxFullSync).
    void runFinfluxFullSync();
  });

  logger.info({ cron: CRON_EXPRESSION }, "Finflux sync scheduler started");
}
