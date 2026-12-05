import type { AuthRequest } from "../../../types/auth";

export function makeAuthorization(overrides: Partial<AuthRequest> = {}): AuthRequest {
  return {
    id: "sample", patientId: "Synthetic Patient", memberId: "", authNumber: "", groupNumber: "", dateOfBirth: "",
    date: new Date(2026, 8, 1), dateStr: "2026-09-01", facility: "Test Facility", payer: "Test Payer", loc: "PHP", status: "Approved", requestedDays: 8, approvedDays: 6, urSpecialist: "",
    ...overrides,
  };
}
