import { useState } from "react";

import type { AuthRequest } from "../types/auth";
import { calculateAuthEndDate, parseDayCount } from "../utils/authSchedule";
import {
  parseCareManagerDetails,
  parseInsurancePhone,
} from "../utils/authorizationContacts";

export interface NewAuthFormState {
  clientName: string;
  memberId: string;
  authNumber: string;
  groupNumber: string;
  dateOfBirth: string;
  admissionDate: string;
  facility: string;
  loc: string;
  status: string;
  startDate: string;
  linkStartToAdmission: boolean;
  linkReviewToEnd: boolean;
  endDate: string;
  programmingDays: string;
  reviewDueDate: string;
  requestedDays: string;
  approvedDays: string;
  insurance: string;
  insurancePlan: string;
  authType: string;
  submissionMethod: string;
  phoneNumber: string;
  phoneExtension: string;
  faxNumber: string;
  faxNumbers: string;
  webPortal: string;
  payerReviewRequired: boolean;
  hasCareManager: boolean;
  careManagerName: string;
  careManagerContactType: string;
  careManagerPhone: string;
  careManagerFax: string;
  careManagerNotes: string;
  legacyCareManagerDetails: string | null;
  denialReasonCategory: string;
  denialReasonNotes: string;
  denialPreventionNotes: string;
  deniedDays: string;
  denialDate: string;
  denialLevelOfCare: string;
  denialSource: string;
  p2pRequested: boolean;
  p2pScheduledAt: string;
  p2pDeadline: string;
  p2pOutcome: string;
  p2pReviewer: string;
  p2pNotes: string;
  appealSubmitted: boolean;
  appealDeadline: string;
  appealOutcome: string;
  appealNotes: string;
  retroRequested: boolean;
  retroDeadline: string;
  retroOutcome: string;
  retroNotes: string;
}

export const DEFAULT_AUTH_FORM: NewAuthFormState = {
  clientName: "",
  memberId: "",
  authNumber: "",
  groupNumber: "",
  dateOfBirth: "",
  admissionDate: "",
  facility: "",
  loc: "DTX",
  status: "Pending",
  startDate: "",
  linkStartToAdmission: true,
  linkReviewToEnd: true,
  endDate: "",
  programmingDays: "7 days/week",
  reviewDueDate: "",
  requestedDays: "",
  approvedDays: "",
  insurance: "",
  insurancePlan: "",

  authType: "Initial",
  submissionMethod: "Web Portal",
  phoneNumber: "",
  phoneExtension: "",
  faxNumber: "",
  faxNumbers: "",
  webPortal: "",
  payerReviewRequired: false,
  hasCareManager: false,
  careManagerName: "",
  careManagerContactType: "",
  careManagerPhone: "",
  careManagerFax: "",
  careManagerNotes: "",
  legacyCareManagerDetails: null,
  denialReasonCategory: "",
  denialReasonNotes: "",
  denialPreventionNotes: "",
  deniedDays: "",
  denialDate: "",
  denialLevelOfCare: "",
  denialSource: "",
  p2pRequested: false,
  p2pScheduledAt: "",
  p2pDeadline: "",
  p2pOutcome: "",
  p2pReviewer: "",
  p2pNotes: "",
  appealSubmitted: false,
  appealDeadline: "",
  appealOutcome: "",
  appealNotes: "",
  retroRequested: false,
  retroDeadline: "",
  retroOutcome: "",
  retroNotes: "",
};

function normalizeFormLoc(loc: string): string {
  const normalizedLoc = loc.trim().toLowerCase();

  if (normalizedLoc === "dtx" || normalizedLoc.includes("detox")) {
    return "DTX";
  }

  if (
    normalizedLoc === "rtc" ||
    normalizedLoc.includes("residential")
  ) {
    return "RTC";
  }

  if (normalizedLoc === "php") {
    return "PHP";
  }

  if (normalizedLoc === "iop") {
    return "IOP";
  }

  return loc;
}

export function getAuthFormFromAuth(auth: AuthRequest): NewAuthFormState {
  return {
    clientName: auth.patientId,
    memberId: auth.memberId,
    authNumber: auth.authNumber,
    groupNumber: auth.groupNumber,
    dateOfBirth: auth.dateOfBirth,
    admissionDate: auth.admissionDate ?? "",
    facility: auth.facility,
    loc: normalizeFormLoc(auth.loc),
    status: auth.status,
    startDate: auth.dateStr || "",
    linkStartToAdmission: (auth.admissionDate ?? "") === (auth.dateStr || ""),
    linkReviewToEnd: (auth.reviewDueDate ?? "") === (auth.authEndDate ?? ""),
    endDate: auth.authEndDate ?? "",
    programmingDays: auth.programmingDays ?? "",
    reviewDueDate: auth.reviewDueDate ?? "",
    requestedDays: String(auth.requestedDays ?? ""),
    approvedDays: String(auth.approvedDays ?? ""),
    insurance: auth.payer,
    insurancePlan: auth.insurancePlan ?? "",
    authType: auth.authType ?? "Initial",
    submissionMethod: auth.submissionMethods ?? "",
    ...parseInsurancePhone(auth.insurancePhone ?? ""),
    faxNumber: auth.insuranceFax ?? "",
    faxNumbers: auth.faxNumbers ?? "",
    webPortal: auth.portalName ?? "",
    payerReviewRequired: false,
    hasCareManager: auth.careManagerEnabled ?? false,
    ...parseCareManagerDetails(auth.careManagerDetails ?? ""),
    denialReasonCategory: auth.denialReasonCategory ?? "",
    denialReasonNotes: auth.denialReasonNotes ?? "",
    denialPreventionNotes: auth.denialPreventionNotes ?? "",
    deniedDays: String(auth.deniedDays ?? ""),
    denialDate: auth.denialDate ?? "",
    denialLevelOfCare: auth.denialLevelOfCare ?? "",
    denialSource: auth.denialSource ?? "",
    p2pRequested: Boolean(auth.p2pRequested),
    p2pScheduledAt: auth.p2pScheduledAt ?? "",
    p2pDeadline: auth.p2pDeadline ?? "",
    p2pOutcome: auth.p2pOutcome ?? "",
    p2pReviewer: auth.p2pReviewer ?? "",
    p2pNotes: auth.p2pNotes ?? "",
    appealSubmitted: Boolean(auth.appealSubmitted),
    appealDeadline: auth.appealDeadline ?? "",
    appealOutcome: auth.appealOutcome ?? "",
    appealNotes: auth.appealNotes ?? "",
    retroRequested: Boolean(auth.retroRequested),
    retroDeadline: auth.retroDeadline ?? "",
    retroOutcome: auth.retroOutcome ?? "",
    retroNotes: auth.retroNotes ?? "",
  };
}

export function getLocChangeAuthFormFromCurrentForm(
  currentForm: NewAuthFormState
): NewAuthFormState {
  return {
    ...currentForm,
    status: "Pending",
    authType: "Concurrent",
    linkStartToAdmission: false,
    linkReviewToEnd: true,
    startDate: "",
    endDate: "",
    reviewDueDate: "",
    requestedDays: "",
    approvedDays: "",
  };
}

interface AuthorizationDraft {
  form: NewAuthFormState;
  endDateCalculated: boolean;
}

function initialDraft(form: NewAuthFormState = DEFAULT_AUTH_FORM): AuthorizationDraft {
  return {
    form,
    endDateCalculated: false,
  };
}

export function useAuthorizationForm() {
  const [draft, setDraft] = useState(() => initialDraft());

  const resetNewAuthForm = () => setDraft(initialDraft());

  const handleNewAuthFieldChange = (
    field: keyof NewAuthFormState,
    value: string | boolean
  ) => {
    setDraft((current) => {
      if (current.form[field] === value) return current;
      const form = { ...current.form, [field]: value };

      if (field === "linkReviewToEnd") {
        if (form.linkReviewToEnd) form.reviewDueDate = form.endDate;
        return { ...current, form };
      }

      if (field === "reviewDueDate") {
        if (form.linkReviewToEnd) return current;
        return { ...current, form };
      }

      if (field === "startDate" && form.linkStartToAdmission) return current;
      if (field === "admissionDate" || field === "linkStartToAdmission") {
        if (!form.linkStartToAdmission) return { ...current, form };
        form.startDate = form.admissionDate;
      }

      if (field === "endDate") {
        if (form.linkReviewToEnd) form.reviewDueDate = form.endDate;
        return { ...current, form, endDateCalculated: false };
      }

      if (!["startDate", "admissionDate", "linkStartToAdmission", "requestedDays", "approvedDays", "programmingDays"].includes(field)) {
        return { ...current, form };
      }

      const approved = parseDayCount(form.approvedDays);
      const requested = parseDayCount(form.requestedDays);
      const calculatedEnd = approved === null || requested === null
        ? ""
        : calculateAuthEndDate(
            form.startDate,
            approved > 0 ? form.approvedDays : form.requestedDays,
            form.programmingDays || "7 days/week"
          );

      if (calculatedEnd || current.endDateCalculated) {
        form.endDate = calculatedEnd;
        if (form.linkReviewToEnd) form.reviewDueDate = calculatedEnd;
      }

      return { ...current, form, endDateCalculated: !!calculatedEnd };
    });
  };

  const loadAuthIntoForm = (auth: AuthRequest) => {
    setDraft(initialDraft(getAuthFormFromAuth(auth)));
  };

  const loadLocChangeAuthForm = () => {
    setDraft((current) => initialDraft(getLocChangeAuthFormFromCurrentForm(current.form)));
  };

  return {
    newAuthForm: draft.form,
    resetNewAuthForm,
    handleNewAuthFieldChange,
    loadAuthIntoForm,
    loadLocChangeAuthForm,
  };
}
