export type Status =
  | "Pending"
  | "Approved"
  | "Denied"
  | "P2P"
  | "Appealed"
  | "No PA Required"
  | "Completed"
  | "Discharged";

export type LOC = "Detox" | "Residential" | "PHP" | "IOP" | "OP" | string;

export type Payer =
  | "BCBS"
  | "Aetna"
  | "Cigna"
  | "UHC"
  | "Optum"
  | "Magellan"
  | string;

export type Facility = string;

export type DenialReason =
  | "Lack of Progress"
  | "Medical Necessity"
  | "Clinicals Not Submitted"
  | "Administrative"
  | "Other";

export interface AuthorizationQualityAlert {
  assessment_id: number | null;
  instrument: string | null;
  assessed_at: string | null;
  days_before_admission?: number | null;
  issues: string[];
}

export interface AuthRequest {
  id: string;
  qualityAlerts?: AuthorizationQualityAlert[];
  isVoided?: boolean;
  voidedAt?: string | null;
  voidedByUserId?: number | null;
  voidReason?: string | null;
  patientId: string;
  memberId: string;
  authNumber: string;
  groupNumber: string;
  dateOfBirth: string;
  admissionDate?: string;
  date: Date;
  dateStr: string;
  facility: Facility;
  payer: Payer;
  insurancePlan?: string;
  loc: LOC;
  status: Status;
  requestedDays: number;
  approvedDays: number;
  denialReason?: DenialReason;
  urSpecialist: string;
  daysToDecision?: number;
  authType?: string;
  submissionMethods?: string;
  portalName?: string;
  insurancePhone?: string;
  insuranceFax?: string;
  faxNumbers?: string;
  careManagerEnabled?: boolean;
  careManagerDetails?: string;
  reviewDueDate?: string;
  authEndDate?: string;
  programmingDays?: string;
  submittedAt?: string | null;
  decisionAt?: string | null;
  denialReasonCategory?: string;
  denialReasonNotes?: string;
  denialPreventionNotes?: string;
  deniedDays?: number;
  denialDate?: string;
  denialThroughDate?: string;
  denialLevelOfCare?: string;
  denialSource?: string;
  p2pRequested?: boolean;
  p2pScheduledAt?: string;
  p2pDeadline?: string;
  p2pDecidedAt?: string;
  p2pOutcome?: string;
  p2pReviewer?: string;
  p2pNotes?: string;
  appealSubmitted?: boolean;
  appealDeadline?: string;
  appealDecidedAt?: string;
  appealOutcome?: string;
  appealNotes?: string;
  retroRequested?: boolean;
  retroDeadline?: string;
  retroDecidedAt?: string;
  retroOutcome?: string;
  retroNotes?: string;
  retroReviewedFrom?: string;
  retroReviewedTo?: string;
  retroReviewedLoc?: string;
  retroReason?: string;
}
