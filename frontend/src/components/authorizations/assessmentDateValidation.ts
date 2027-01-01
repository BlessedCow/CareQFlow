import { format } from "date-fns";
import { parseDateOnly } from "../../utils/authSchedule";

export function isPreAdmissionAssessment(
  assessedAt: string,
  admissionDate?: string
): boolean {
  const assessedDate = assessedAt.slice(0, 10);
  return (
    !!admissionDate &&
    !!parseDateOnly(assessedDate) &&
    assessedDate < admissionDate
  );
}

export function daysBeforeAdmission(assessedAt: string, admissionDate?: string): number | null {
  const assessment = parseDateOnly(assessedAt.slice(0, 10));
  const admission = admissionDate ? parseDateOnly(admissionDate) : null;
  if (!assessment || !admission || assessment >= admission) return null;
  return (admission.getTime() - assessment.getTime()) / 86_400_000;
}

export function getAssessmentDateError(
  assessedAt: string,
  admissionDate?: string,
  hasSupportingPdf = false,
  dateOfBirth?: string
): string | null {
  const assessedDate = assessedAt.slice(0, 10);

  if (!parseDateOnly(assessedDate)) {
    return "Enter a valid assessment date.";
  }

  if (assessedDate > format(new Date(), "yyyy-MM-dd")) {
    return "Assessment date cannot be in the future.";
  }

  if (dateOfBirth && parseDateOnly(dateOfBirth) && assessedDate < dateOfBirth) {
    return "Assessment date cannot precede date of birth.";
  }

  if (
    !hasSupportingPdf &&
    isPreAdmissionAssessment(assessedAt, admissionDate)
  ) {
    return "A pre-admission assessment requires a supporting PDF.";
  }

  return null;
}
