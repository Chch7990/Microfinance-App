export type FamilyMember = {
  name: string;
  relation: string;
  age: string;
  gender: string;
  occupation: string;
};

export type OtherLoanRow = {
  bank: string;
  accountStatus: string;
  loanAmount: string;
  outstanding: string;
  emi: string;
  tenureLeft: string;
  loanCategory: string;
  gender: string;
  ownershipType: string;
};

export type PhotoEntry = {
  label: string;
  data: string; // data URL
};

export type PdPayload = {
  // Client search / decision
  clientId: string;
  clientType: string;

  // Applicant
  ilClientId: string;
  loanId: string;
  name: string;
  fatherName: string;
  dob: string;
  age: string;
  gender: string;
  marital: string;
  mobile: string;
  altMobile: string;
  address: string;
  permAddress: string;
  state: string;
  pin: string;
  residenceStability: string;
  branch: string;
  occupation: string;
  distanceFromBranch: string;
  contactNos: string;
  designation: string;
  pdDoneBy: string;
  empId: string;
  applicantUID: string;
  applicantVID: string;
  applicantPAN: string;

  // Co-applicant
  caName: string;
  caRelation: string;
  caDob: string;
  caAge: string;
  caGender: string;
  caMobile: string;
  caOccupation: string;
  caUID: string;
  caVID: string;
  caPAN: string;

  family: FamilyMember[]; // length 10

  // Bank
  bk1Name: string;
  bk1AccNo: string;
  bk1Type: string;
  bk1Holder: string;
  bk1Ifsc: string;
  bk1Abb: string;
  bk2Name: string;
  bk2AccNo: string;
  bk2Type: string;
  bk2Holder: string;
  bk2Ifsc: string;
  bk2Abb: string;

  otherLoans: OtherLoanRow[]; // dynamic length — defaults to 10, grows/shrinks via "Add Row" / autofill

  // Eligibility
  ei_turnover: string;
  ei_margin: string;
  ei_bizexp: string;
  ei_cows: string;
  ei_buffalo: string;
  ei_cow_milk: string;
  ei_buf_milk: string;
  ei_cow_rate: string;
  ei_buf_rate: string;
  ei_feedcost: string;
  ei_agri_monthly: string;
  ei_total_land: string;
  ei_s1_crop: string;
  ei_s1_per_vigha: string;
  ei_s2_crop: string;
  ei_s2_per_vigha: string;
  ei_s3_crop: string;
  ei_s3_per_vigha: string;
  ei_other_name: string;
  ei_other_income: string;
  ei_hh_exp: string;
  ei_applied: string;
  ei_tenure: string;
  ei_roi: string;

  // Reference
  ref1Name: string;
  ref1Relation: string;
  ref1Mobile: string;
  ref1Address: string;
  ref1Verified: string;
  ref2Name: string;
  ref2Relation: string;
  ref2Mobile: string;
  ref2Address: string;
  ref2Verified: string;

  // Case study
  caseStudy: string;
  decision: string; // "Pass" | "Fail" | ""
  decisionRemark: string;

  // EMP details
  emp_name: string;
  emp_code: string;
  emp_designation: string;
  emp_branch: string;
  emp_date: string;
  submitLat: string;
  submitLng: string;
};

export const emptyPayload: PdPayload = {
  clientId: "",
  clientType: "",
  ilClientId: "",
  loanId: "",
  name: "",
  fatherName: "",
  dob: "",
  age: "",
  gender: "Male",
  marital: "Married",
  mobile: "",
  altMobile: "",
  address: "",
  permAddress: "",
  state: "",
  pin: "",
  residenceStability: "",
  branch: "",
  occupation: "",
  distanceFromBranch: "",
  contactNos: "",
  designation: "",
  pdDoneBy: "",
  empId: "",
  applicantUID: "",
  applicantVID: "",
  applicantPAN: "",
  caName: "",
  caRelation: "Spouse",
  caDob: "",
  caAge: "",
  caGender: "Male",
  caMobile: "",
  caOccupation: "",
  caUID: "",
  caVID: "",
  caPAN: "",
  family: Array.from({ length: 10 }, () => ({
    name: "",
    relation: "",
    age: "",
    gender: "",
    occupation: "",
  })),
  bk1Name: "",
  bk1AccNo: "",
  bk1Type: "Saving",
  bk1Holder: "",
  bk1Ifsc: "",
  bk1Abb: "",
  bk2Name: "",
  bk2AccNo: "",
  bk2Type: "Saving",
  bk2Holder: "",
  bk2Ifsc: "",
  bk2Abb: "",
  otherLoans: Array.from({ length: 10 }, () => ({
    bank: "",
    accountStatus: "",
    loanAmount: "",
    outstanding: "",
    emi: "",
    tenureLeft: "",
    loanCategory: "",
    gender: "",
    ownershipType: "",
  })),
  ei_turnover: "",
  ei_margin: "",
  ei_bizexp: "",
  ei_cows: "",
  ei_buffalo: "",
  ei_cow_milk: "",
  ei_buf_milk: "",
  ei_cow_rate: "38",
  ei_buf_rate: "55",
  ei_feedcost: "",
  ei_agri_monthly: "",
  ei_total_land: "",
  ei_s1_crop: "",
  ei_s1_per_vigha: "",
  ei_s2_crop: "",
  ei_s2_per_vigha: "",
  ei_s3_crop: "",
  ei_s3_per_vigha: "",
  ei_other_name: "",
  ei_other_income: "",
  ei_hh_exp: "",
  ei_applied: "",
  ei_tenure: "24",
  ei_roi: "27",
  ref1Name: "",
  ref1Relation: "",
  ref1Mobile: "",
  ref1Address: "",
  ref1Verified: "",
  ref2Name: "",
  ref2Relation: "",
  ref2Mobile: "",
  ref2Address: "",
  ref2Verified: "",
  caseStudy: "",
  decision: "",
  decisionRemark: "",
  emp_name: "",
  emp_code: "",
  emp_designation: "",
  emp_branch: "",
  emp_date: "",
  submitLat: "",
  submitLng: "",
};

export type PdApplication = {
  id: string;
  ownerUid: string;
  ownerName: string;
  ownerBranch: string;
  clientId: string;
  clientName: string;
  status: string;
  remarks?: string;
  payload: PdPayload;
  photos: PhotoEntry[];
  submittedAt: number;
  decidedAt?: number | null;
};

// Mirrors the server's `MasterClientFields` (see
// artifacts/api-server/src/lib/pdMasterClients.ts) — these are the actual
// field names returned by GET /pd/master-clients, already extracted from
// the raw CSV/report row (available separately as `raw`).
export type PdMasterClient = {
  id: number;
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
  raw: Record<string, unknown>;
};

export type PdSection =
  | "clientSearch"
  | "applicant"
  | "coapplicant"
  | "family"
  | "bank"
  | "otherloans"
  | "eligibility"
  | "reference"
  | "casestudy"
  | "photos"
  | "empdetails"
  | "submit";

export const PD_SECTIONS: { id: PdSection; label: string; icon: string }[] = [
  { id: "clientSearch", label: "Client Decision", icon: "🔖" },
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
  { id: "submit", label: "Submit Application", icon: "🚀" },
];
