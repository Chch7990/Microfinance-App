import { inArray } from "drizzle-orm";
import { db, pdMasterClientsTable } from "@workspace/db";

// Case- and whitespace-insensitive key lookup so Excel/CSV header variants
// like "Client ID", "Client Id", "client_id", "CLIENTID" all match.
export function normKey(k: string): string {
  return String(k).toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export function pickField(row: Record<string, unknown>, candidates: string[]): string {
  const map: Record<string, unknown> = {};
  for (const k of Object.keys(row)) map[normKey(k)] = row[k];
  for (const c of candidates) {
    const v = map[normKey(c)];
    if (v != null && String(v).trim() !== "") return String(v).trim();
  }
  return "";
}

// Final, confirmed column headers — one per source:
//  - Master Clients: CSV from the Finflux "PD_Report_Individual_Loan"
//    report and the manual master-clients file upload.
//  - Other Loans: CSV from the Finflux "Credit_Underwriting" report and the
//    manual other-loans file upload.
// `pickField`/`normKey` are still case- and whitespace-insensitive, so minor
// formatting differences (extra spaces, casing) between the CSV and the
// upload template still match — but we no longer carry a long list of
// speculative header variants that aren't actually produced anywhere.
export const CLIENT_ID_KEYS = ["Client ID (IL)", "Final Client id ID"];
// Client Name / Branch have shown up under a couple of different real-world
// headers in the actual Finflux export, so a few fallbacks are kept here
// (unlike the single-header fields below, which have been confirmed exact).
export const CLIENT_NAME_KEYS = ["Full Name", "Client Name", "Applicant Name", "Name"];
export const FATHER_HUSBAND_NAME_KEYS = ["Father/Husband Name"];
export const BRANCH_KEYS = ["Branch Name", "Branch", "BranchName"];
export const STATE_KEYS = ["State"];
export const LOAN_ID_KEYS = ["Loan ID (IL)"];
// The current master upload uses "MFI Loan ID". Keep the legacy header as a
// fallback so older uploads remain readable, but new uploads always prefer the
// loan identifier.
export const MFI_CLIENT_ID_KEYS = ["MFI Loan ID", "MFI Client ID"];
export const DATE_OF_BIRTH_KEYS = ["Date of Birth"];
export const CO_APPLICANT_NAME_KEYS = ["Co-Applicant Name"];
export const CO_APPLICANT_DOB_KEYS = ["Date of Birth_2"];
export const GENDER_KEYS = ["Appicant Gender"];
export const CO_APPLICANT_GENDER_KEYS = ["Co-applicant Gender"];
export const MARITAL_STATUS_KEYS = ["Marital Status"];
export const MOBILE_NO_KEYS = ["Applicant Mobile No."];
export const CO_APPLICANT_MOBILE_KEYS = ["Co-applicant Mobile No."];
export const CURRENT_ADDRESS_KEYS = ["Current Address"];
export const PERMANENT_ADDRESS_KEYS = ["Permanent Address"];
export const UID_KEYS = ["Applicant UID"];
export const VID_KEYS = ["Applicant VID"];
export const PAN_KEYS = ["Applicant Pan Card"];
export const CO_APPLICANT_UID_KEYS = ["Co-Applicant UID"];
export const CO_APPLICANT_VID_KEYS = ["Co-Applicant VID"];
export const CO_APPLICANT_PAN_KEYS = ["Co-Applicant Pan Card"];
export const CLIENT_CB_STATUS_KEYS = ["Client CB Status"];

export type MasterClientFields = {
  clientId: string;
  loanId: string;
  mfiClientId: string;
  fullName: string;
  fatherHusbandName: string;
  dateOfBirth: string;
  gender: string;
  maritalStatus: string;
  mobileNo: string;
  currentAddress: string;
  permanentAddress: string;
  state: string;
  branchName: string;
  uid: string;
  vid: string;
  panCard: string;
  coApplicantName: string;
  coApplicantDob: string;
  coApplicantGender: string;
  coApplicantMobile: string;
  coApplicantUid: string;
  coApplicantVid: string;
  coApplicantPanCard: string;
  clientCbStatus: string;
};

export function extractMasterClientFields(row: Record<string, unknown>): MasterClientFields {
  return {
    clientId: pickField(row, CLIENT_ID_KEYS),
    loanId: pickField(row, LOAN_ID_KEYS),
    mfiClientId: pickField(row, MFI_CLIENT_ID_KEYS),
    fullName: pickField(row, CLIENT_NAME_KEYS),
    fatherHusbandName: pickField(row, FATHER_HUSBAND_NAME_KEYS),
    dateOfBirth: pickField(row, DATE_OF_BIRTH_KEYS),
    gender: pickField(row, GENDER_KEYS),
    maritalStatus: pickField(row, MARITAL_STATUS_KEYS),
    mobileNo: pickField(row, MOBILE_NO_KEYS),
    currentAddress: pickField(row, CURRENT_ADDRESS_KEYS),
    permanentAddress: pickField(row, PERMANENT_ADDRESS_KEYS),
    state: pickField(row, STATE_KEYS),
    branchName: pickField(row, BRANCH_KEYS),
    uid: pickField(row, UID_KEYS),
    vid: pickField(row, VID_KEYS),
    panCard: pickField(row, PAN_KEYS),
    coApplicantName: pickField(row, CO_APPLICANT_NAME_KEYS),
    coApplicantDob: pickField(row, CO_APPLICANT_DOB_KEYS),
    coApplicantGender: pickField(row, CO_APPLICANT_GENDER_KEYS),
    coApplicantMobile: pickField(row, CO_APPLICANT_MOBILE_KEYS),
    coApplicantUid: pickField(row, CO_APPLICANT_UID_KEYS),
    coApplicantVid: pickField(row, CO_APPLICANT_VID_KEYS),
    coApplicantPanCard: pickField(row, CO_APPLICANT_PAN_KEYS),
    clientCbStatus: pickField(row, CLIENT_CB_STATUS_KEYS),
  };
}

export type UpsertMasterClientsResult =
  | { ok: true; count: number; inserted: number; skipped: number; headersDetected: string[] }
  | { ok: false; error: string; headersDetected: string[]; skipped: number };

// Shared by the manual bulk-upload endpoint and the automated Finflux sync
// job. Existing rows are always overridden by incoming rows with the same
// clientId; rows not present in the upload are left untouched.
export async function upsertMasterClients(
  rows: Array<Record<string, unknown>>,
): Promise<UpsertMasterClientsResult> {
  const now = Date.now();
  const headersDetected = rows[0] ? Object.keys(rows[0]) : [];

  const byClientId = new Map<string, { clientId: string; data: Record<string, unknown>; createdAt: number }>();
  let skipped = 0;
  for (const row of rows) {
    const cid = pickField(row, CLIENT_ID_KEYS);
    if (!cid) {
      skipped++;
      continue;
    }
    // If the same clientId appears more than once in one upload, last row wins.
    byClientId.set(cid, { clientId: cid, data: row, createdAt: now });
  }

  // Safety: if all rows had missing Client ID, do NOT wipe existing data.
  if (byClientId.size === 0) {
    return {
      ok: false,
      error: `No 'Client ID' column found in uploaded file. Detected headers: ${headersDetected.join(", ") || "(none)"}. Acceptable headers: ${CLIENT_ID_KEYS.join(" / ")}.`,
      headersDetected,
      skipped,
    };
  }

  const cleaned = Array.from(byClientId.values());
  const clientIds = cleaned.map((c) => c.clientId);

  // Override existing rows for the uploaded clientIds, then insert the new data.
  if (clientIds.length > 0) {
    await db.delete(pdMasterClientsTable).where(inArray(pdMasterClientsTable.clientId, clientIds));
  }

  const chunkSize = 500;
  for (let i = 0; i < cleaned.length; i += chunkSize) {
    await db.insert(pdMasterClientsTable).values(cleaned.slice(i, i + chunkSize));
  }
  const total = await db.$count(pdMasterClientsTable);
  return { ok: true, count: total, inserted: cleaned.length, skipped, headersDetected };
}
