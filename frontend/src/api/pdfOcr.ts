export const ocrStatuses = [
  "not_requested", "not_needed", "completed", "limited", "unavailable", "failed", "timed_out",
] as const;
export type PdfOcrStatus = typeof ocrStatuses[number];

export const vobConflictLabels = {
  admit_date_range: "admission date range",
  facility: "facility",
  patient_name: "patient name",
  patient_dob: "date of birth",
  insurance_company: "insurance company",
  insurance_phone: "insurance phone",
  authorization_phone: "authorization phone",
  medical_member_id: "medical member ID",
  medical_group_number: "medical group number",
  behavioral_health_member_id: "behavioral health member ID",
  behavioral_health_group_number: "behavioral health group number",
};

const INVALID_PREVIEW = "Invalid PDF preview response.";

export function parsePdfOcrStatus(value: unknown): PdfOcrStatus | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !ocrStatuses.some((status) => status === value)) {
    throw new Error(INVALID_PREVIEW);
  }
  return value as PdfOcrStatus;
}

export function parsePdfPages(items: unknown): number[] | undefined {
  if (items === undefined) return undefined;
  if (!Array.isArray(items) || items.length > 500 || items.some((page, i) =>
    !Number.isSafeInteger(page) || page < 1 || page > 500 || (i > 0 && page <= items[i - 1])
  )) throw new Error(INVALID_PREVIEW);
  return items;
}

export function pdfOcrNotice(status: PdfOcrStatus | undefined): string | null {
  switch (status) {
    case "limited": return "Local OCR processed only the first eligible pages within its page limit. Review any missing values manually.";
    case "unavailable": return "Local OCR is unavailable. Only native PDF extraction was used.";
    case "failed": return "Local OCR could not process the document. Native PDF extraction was preserved.";
    case "timed_out": return "Local OCR exceeded its processing time limit. Native PDF extraction was preserved.";
    default: return null;
  }
}

