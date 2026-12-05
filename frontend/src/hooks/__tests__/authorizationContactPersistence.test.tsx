import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { authenticatedFetch } from "../../api/client";
import { fetchAuthRequests } from "../../api/authStatus";
import { useAuthorizationForm } from "../useAuthorizationForm";
import { useAuthorizationMutations } from "../useAuthorizationMutations";

vi.mock("../../api/client", () => ({
  API_BASE_URL: "",
  authenticatedFetch: vi.fn(),
}));

const structuredDetails = [
  "Name: Synthetic Care Manager",
  "Contact Type: Phone",
  "Phone: 555-123-4567",
  "Fax: 555-222-3333",
  "Notes: First follow-up note",
  "Second follow-up note",
].join("\n");

const apiRecord = {
  id: 1,
  client_name: "Synthetic Patient",
  facility: "Test Facility",
  insurance: "Test Payer",
  loc: "PHP",
  status: "Approved",
  auth_type: "Initial",
  auth_start_date: "2026-03-06",
  submission_methods: "Live Call",
  insurance_phone: "555-111-2222 ext. 42",
  insurance_fax: "555-333-4444",
  fax_numbers: "555-777-8888",
  portal_name: "Test Portal",
  care_manager_enabled: true,
  care_manager_details: structuredDetails,
};

function jsonResponse(value: unknown) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function useContactDraft() {
  return {
    ...useAuthorizationForm(),
    ...useAuthorizationMutations(),
  };
}

async function fetchExisting(overrides: Partial<typeof apiRecord> = {}) {
  const record = { ...apiRecord, ...overrides };

  vi.mocked(authenticatedFetch).mockResolvedValueOnce(
    jsonResponse({ auths: [record] })
  );

  const [auth] = await fetchAuthRequests();

  return auth;
}

function lastPayload() {
  const calls = vi.mocked(authenticatedFetch).mock.calls;
  const init = calls[calls.length - 1]?.[1];

  return JSON.parse(String(init?.body));
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("authorization contact persistence", () => {
  it("restores structured contact fields and preserves them on unrelated edits", async () => {
    const auth = await fetchExisting();
    const { result } = renderHook(useContactDraft);

    act(() => result.current.loadAuthIntoForm(auth));

    expect(result.current.newAuthForm).toMatchObject({
      phoneNumber: "555-111-2222",
      phoneExtension: "42",
      faxNumber: "555-333-4444",
      faxNumbers: "555-777-8888",
      webPortal: "Test Portal",
      hasCareManager: true,
      careManagerName: "Synthetic Care Manager",
      careManagerContactType: "Phone",
      careManagerPhone: "555-123-4567",
      careManagerFax: "555-222-3333",
      careManagerNotes: "First follow-up note\nSecond follow-up note",
      legacyCareManagerDetails: null,
    });

    act(() => {
      result.current.handleNewAuthFieldChange(
        "clientName",
        "Updated Synthetic Patient"
      );
    });

    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse(apiRecord)
    );

    await act(async () => {
      await result.current.saveAuthorization({
        editingAuthId: auth.id,
        form: result.current.newAuthForm,
      });
    });

    expect(lastPayload()).toMatchObject({
      client_name: "Updated Synthetic Patient",
      insurance_phone: apiRecord.insurance_phone,
      insurance_fax: apiRecord.insurance_fax,
      fax_numbers: apiRecord.fax_numbers,
      portal_name: apiRecord.portal_name,
      care_manager_enabled: true,
      care_manager_details: structuredDetails,
    });
  });

  it("preserves and permits editing unstructured legacy information", async () => {
    const legacy = "Synthetic care manager, call weekdays.\nExtension 42";

    const auth = await fetchExisting({
      care_manager_details: legacy,
    });

    const { result } = renderHook(useContactDraft);

    act(() => result.current.loadAuthIntoForm(auth));

    expect(result.current.newAuthForm.legacyCareManagerDetails).toBe(legacy);

    expect(result.current.newAuthForm.careManagerName).toBe("");

    act(() => {
      result.current.handleNewAuthFieldChange(
        "legacyCareManagerDetails",
        `${legacy}\nUpdated contact note`
      );
    });

    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse(apiRecord)
    );

    await act(async () => {
      await result.current.saveAuthorization({
        editingAuthId: auth.id,
        form: result.current.newAuthForm,
      });
    });

    expect(lastPayload().care_manager_details).toBe(
      `${legacy}\nUpdated contact note`
    );
  });

  it("retains ambiguous legacy details when disabled and submission method changes", async () => {
    const legacy = "Name: First Contact\nName: Second Contact";

    const auth = await fetchExisting({
      care_manager_enabled: false,
      care_manager_details: legacy,
      insurance_phone: "+44 20 1234 5678",
    });

    const { result } = renderHook(useContactDraft);

    act(() => result.current.loadAuthIntoForm(auth));

    expect(result.current.newAuthForm.hasCareManager).toBe(false);
    expect(result.current.newAuthForm.legacyCareManagerDetails).toBe(legacy);

    act(() => {
      result.current.handleNewAuthFieldChange("submissionMethod", "Web Portal");
    });

    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse(apiRecord)
    );

    await act(async () => {
      await result.current.saveAuthorization({
        editingAuthId: auth.id,
        form: result.current.newAuthForm,
      });
    });

    expect(lastPayload()).toMatchObject({
      submission_methods: "Web Portal",
      insurance_phone: "+44 20 1234 5678",
      insurance_fax: apiRecord.insurance_fax,
      fax_numbers: apiRecord.fax_numbers,
      care_manager_enabled: false,
      care_manager_details: legacy,
    });

    act(() => result.current.resetNewAuthForm());

    expect(result.current.newAuthForm).toMatchObject({
      phoneNumber: "",
      phoneExtension: "",
      faxNumber: "",
      faxNumbers: "",
      hasCareManager: false,
      legacyCareManagerDetails: null,
    });
  });

  it("serializes new care manager details and independent fax numbers", async () => {
    const { result } = renderHook(useContactDraft);

    act(() => {
      result.current.handleNewAuthFieldChange("faxNumber", "555-111-2222");

      result.current.handleNewAuthFieldChange("faxNumbers", "555-333-4444");

      result.current.handleNewAuthFieldChange("hasCareManager", true);

      result.current.handleNewAuthFieldChange(
        "careManagerName",
        "Synthetic Contact"
      );

      result.current.handleNewAuthFieldChange(
        "careManagerNotes",
        "First line\nSecond line"
      );
    });

    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse(apiRecord)
    );

    await act(async () => {
      await result.current.saveAuthorization({
        editingAuthId: null,
        form: result.current.newAuthForm,
      });
    });

    expect(lastPayload()).toMatchObject({
      insurance_fax: "555-111-2222",
      fax_numbers: "555-333-4444",
      care_manager_enabled: true,
      care_manager_details:
        "Name: Synthetic Contact\nNotes: First line\nSecond line",
    });
  });
});
