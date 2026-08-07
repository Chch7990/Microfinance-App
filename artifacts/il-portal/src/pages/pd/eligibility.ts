import type { PdPayload } from "./types";

const num = (v: string) => (v === "" ? 0 : Number(v) || 0);

export type EligResult = {
  bizNet: number;
  milkNet: number;
  agriNet: number;
  agriMonthly: number;
  totalAgriYear: number;
  s1Total: number;
  s2Total: number;
  s3Total: number;
  otherIncome: number;
  hhExpense: number;
  totalIncome: number;
  totalExpense: number;
  netDisposable: number;
  emiObligation: number;
  freeForEmi: number;
  applied: number;
  newEmi: number;
  totalNewEmi: number;
  foir: number;
  eligibleEmi: number;
  eligibleLoan: number;
  maxEmiCapacity: number;
  availableEmi: number;
  totalObligationAfterNew: number;
  decision: "Eligible" | "Borderline" | "Not Eligible" | "—";
};

export function calcEligibility(p: PdPayload): EligResult {
  const turnover = num(p.ei_turnover);
  const margin = num(p.ei_margin) / 100;
  const bizExp = num(p.ei_bizexp);
  const bizNet = Math.max(0, turnover * margin - bizExp);

  const cowMilk = num(p.ei_cow_milk) * num(p.ei_cows);
  const bufMilk = num(p.ei_buf_milk) * num(p.ei_buffalo);
  const milkRev =
    cowMilk * num(p.ei_cow_rate) * 30 + bufMilk * num(p.ei_buf_rate) * 30;
  const milkNet = Math.max(0, milkRev - num(p.ei_feedcost));

  // Agriculture Income — season-based calculation
  const totalLand = num(p.ei_total_land);
  const s1Total = totalLand * num(p.ei_s1_per_vigha);
  const s2Total = totalLand * num(p.ei_s2_per_vigha);
  const s3Total = totalLand * num(p.ei_s3_per_vigha);
  const totalAgriYear = s1Total + s2Total + s3Total;
  // If season data entered, derive monthly from seasons; else use manual override
  const agriMonthly = totalAgriYear > 0 ? totalAgriYear / 12 : num(p.ei_agri_monthly);
  const agriNet = agriMonthly;

  const otherIncome = num(p.ei_other_income);
  const hhExpense = num(p.ei_hh_exp);

  const totalIncome = bizNet + milkNet + agriNet + otherIncome;
  const totalExpense = hhExpense;
  const netDisposable = totalIncome - totalExpense;

  const emiObligation = p.otherLoans.reduce((acc, r) => acc + num(r.emi), 0);
  const freeForEmi = netDisposable - emiObligation;

  const applied = num(p.ei_applied);
  const tenure = Math.max(1, num(p.ei_tenure) || 24);
  const roi = (num(p.ei_roi) || 0) / 12 / 100;
  const newEmi = roi > 0
    ? (applied * roi * Math.pow(1 + roi, tenure)) / (Math.pow(1 + roi, tenure) - 1)
    : applied / tenure;

  const totalNewEmi = emiObligation + newEmi;
  // FOIR = (existing EMI + proposed EMI) ÷ Net Monthly Income × 100
  const foir = netDisposable > 0 ? (totalNewEmi / netDisposable) * 100 : 0;

  // Max EMI Capacity = 50% of Net Monthly Income
  const maxEmiCapacity = Math.max(0, netDisposable * 0.5);
  // Available EMI = Max - Existing
  const availableEmi = Math.max(0, maxEmiCapacity - emiObligation);
  // Total Obligation after New Loan = Existing + Proposed
  const totalObligationAfterNew = emiObligation + newEmi;

  const eligibleEmi = availableEmi;
  const eligibleLoan = roi > 0
    ? (eligibleEmi * (Math.pow(1 + roi, tenure) - 1)) / (roi * Math.pow(1 + roi, tenure))
    : eligibleEmi * tenure;

  let decision: EligResult["decision"] = "—";
  if (applied > 0) {
    if (foir <= 50) decision = "Eligible";
    else if (foir <= 55) decision = "Borderline";   // 51–55% → Borderline
    else decision = "Not Eligible";                  // >55% → Fail
  }

  return {
    bizNet,
    milkNet,
    agriNet,
    agriMonthly: Math.round(agriMonthly),
    totalAgriYear: Math.round(totalAgriYear),
    s1Total: Math.round(s1Total),
    s2Total: Math.round(s2Total),
    s3Total: Math.round(s3Total),
    otherIncome,
    hhExpense,
    totalIncome,
    totalExpense,
    netDisposable,
    emiObligation,
    freeForEmi,
    applied,
    newEmi: Math.round(newEmi),
    totalNewEmi: Math.round(totalNewEmi),
    foir,
    eligibleEmi: Math.round(eligibleEmi),
    eligibleLoan: Math.round(eligibleLoan),
    maxEmiCapacity: Math.round(maxEmiCapacity),
    availableEmi: Math.round(availableEmi),
    totalObligationAfterNew: Math.round(totalObligationAfterNew),
    decision,
  };
}

export const inr = (n: number) =>
  "₹" + Math.round(n).toLocaleString("en-IN");
