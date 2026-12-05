export function validateAssessmentPdf(file: File): string | null {
  if (
    !file.name.toLowerCase().endsWith(".pdf") ||
    (file.type !== "" && file.type !== "application/pdf")
  ) {
    return "Only PDF documents can be uploaded.";
  }
  if (file.size === 0) return "The selected PDF is empty.";
  if (file.size > 10 * 1024 * 1024) {
    return "The selected PDF exceeds the 10 MiB file size limit.";
  }
  return null;
}
