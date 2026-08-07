import { inArray } from "drizzle-orm";
import { db, pdOtherLoansTable } from "@workspace/db";
import { pickField, CLIENT_ID_KEYS } from "./pdMasterClients";

export type UpsertOtherLoansResult =
  | { ok: true; count: number; inserted: number; skipped: number; headersDetected: string[] }
  | { ok: false; error: string; headersDetected: string[]; skipped: number };

// Shared by the manual bulk-upload endpoint (/pd/other-loans/bulk) and the
// automated Credit Underwriting Finflux sync job. A client can have multiple
// loan rows in the source CSV — all of them are kept. For any clientId
// present in the upload, its existing rows are deleted first, then all rows
// from the upload (which may include several rows per clientId) are
// inserted; clientIds not present in the upload are left untouched (no
// whole-table "replace").
export async function upsertOtherLoans(
  rows: Array<Record<string, unknown>>,
): Promise<UpsertOtherLoansResult> {
  const now = Date.now();
  const headersDetected = rows[0] ? Object.keys(rows[0]) : [];

  const cleaned: Array<{ clientId: string; data: Record<string, unknown>; createdAt: number }> = [];
  const clientIdSet = new Set<string>();
  let skipped = 0;
  for (const row of rows) {
    const cid = pickField(row, CLIENT_ID_KEYS);
    if (!cid) {
      skipped++;
      continue;
    }
    // Keep every row for a clientId (a client can have multiple loan rows).
    cleaned.push({ clientId: cid, data: row, createdAt: now });
    clientIdSet.add(cid);
  }

  // Safety: if all rows had missing Client ID, do NOT touch existing data.
  if (cleaned.length === 0) {
    return {
      ok: false,
      error: `No 'Client ID' column found in uploaded file. Detected headers: ${headersDetected.join(", ") || "(none)"}. Acceptable headers: ${CLIENT_ID_KEYS.join(" / ")}.`,
      headersDetected,
      skipped,
    };
  }

  const clientIds = Array.from(clientIdSet);

  // Override existing rows for the uploaded clientIds, then insert the new data.
  if (clientIds.length > 0) {
    await db.delete(pdOtherLoansTable).where(inArray(pdOtherLoansTable.clientId, clientIds));
  }

  const chunkSize = 500;
  for (let i = 0; i < cleaned.length; i += chunkSize) {
    await db.insert(pdOtherLoansTable).values(cleaned.slice(i, i + chunkSize));
  }
  const total = await db.$count(pdOtherLoansTable);
  return { ok: true, count: total, inserted: cleaned.length, skipped, headersDetected };
}
