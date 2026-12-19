import type { NewAuthFormState } from "../hooks/useAuthorizationForm";
import { parseDateOnly, parseDayCount } from "./authSchedule";

export type AuthorizationFormErrors = Partial<
  Record<keyof NewAuthFormState, string>
>;

function isValidIsoDate(value: string): boolean {
  return !value || parseDateOnly(value) !== null;
}

function isFutureDate(value: string): boolean {
  if (!value) {
    return false;
  }

  const today = new Date();
  const localDate = `${String(today.getFullYear()).padStart(4, "0")}-${String(
    today.getMonth() + 1
  ).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

  return value > localDate;
}

export function validateAuthorizationForm(
  form: NewAuthFormState
): AuthorizationFormErrors {
  const errors: AuthorizationFormErrors = {};

  if (!form.clientName.trim()) {
    errors.clientName = "Patient name is required.";
  }

  if (!form.facility.trim()) {
    errors.facility = "Facility is required.";
  }

  if (!form.loc.trim()) {
    errors.loc = "Level of care is required.";
  }

  if (!form.authType.trim()) {
    errors.authType = "Authorization type is required.";
  }

  if (!form.status.trim()) {
    errors.status = "Status is required.";
  }

  if (parseDayCount(form.requestedDays) === null) {
    errors.requestedDays =
      "Days requested must be a non-negative whole number within the supported range.";
  }

  if (parseDayCount(form.approvedDays) === null) {
    errors.approvedDays =
      "Days approved must be a non-negative whole number within the supported range.";
  }

  if (form.dateOfBirth && !isValidIsoDate(form.dateOfBirth)) {
    errors.dateOfBirth = "Date of birth must use YYYY-MM-DD format.";
  } else if (isFutureDate(form.dateOfBirth)) {
    errors.dateOfBirth = "Date of birth cannot be in the future.";
  }

  if (form.admissionDate && !isValidIsoDate(form.admissionDate)) {
    errors.admissionDate = "Admission date must use YYYY-MM-DD format.";
  } else if (isFutureDate(form.admissionDate)) {
    errors.admissionDate = "Admission date cannot be in the future.";
  }

  if (form.startDate && !isValidIsoDate(form.startDate)) {
    errors.startDate = "Authorization start date must use YYYY-MM-DD format.";
  }

  if (form.endDate && !isValidIsoDate(form.endDate)) {
    errors.endDate = "Authorization end date must use YYYY-MM-DD format.";
  }

  if (form.reviewDueDate && !isValidIsoDate(form.reviewDueDate)) {
    errors.reviewDueDate = "Review due date must use YYYY-MM-DD format.";
  }

  if (
    isValidIsoDate(form.startDate) &&
    isValidIsoDate(form.endDate) &&
    form.startDate &&
    form.endDate &&
    form.endDate < form.startDate
  ) {
    errors.endDate = "Authorization end date cannot be before the start date.";
  }

  return errors;
}

export function hasAuthorizationFormErrors(
  errors: AuthorizationFormErrors
): boolean {
  return Object.keys(errors).length > 0;
}
