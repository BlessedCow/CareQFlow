import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { authenticatedFetch } from "../../../api/client";
import type { PdfIntakePreview } from "../../../api/pdfIntake";
import { useAuthorizationForm } from "../../../hooks/useAuthorizationForm";
import { useAuthorizationMutations } from "../../../hooks/useAuthorizationMutations";
import { AuthorizationsPage } from "../../../pages/AuthorizationsPage";

vi.mock("../../../api/client", () => ({
  API_BASE_URL: "",
  authenticatedFetch: vi.fn(),
}));

const candidate = (value: string) => ({
  value,
  source: "form_field" as const,
  confidence: "high" as const,
  needs_review: false,
});
const preview: PdfIntakePreview = {
  template_id: "standard_vob_v1",
  template_matched: true,
  has_usable_text: true,
  client_name: candidate("Extracted Synthetic Patient"),
  facility: candidate("Test Facility"),
  insurance: candidate("Other Payer"),
  date_of_birth: candidate("01/02/1990"),
  admit_date_range: candidate("03/06/2026 - 03/08/2026"),
  authorization_phone: candidate("555-111-2222 ext. 9"),
  insurance_phone: null,
  medical_member_id: candidate("MED-001"),
  medical_group_number: candidate("MED-GROUP"),
  behavioral_health_member_id: candidate("BH-001"),
  behavioral_health_group_number: candidate("BH-GROUP"),
};
const json = (value: unknown) =>
  new Response(JSON.stringify(value), {
    headers: { "Content-Type": "application/json" },
  });
const noop = () => {};

function renderWorkspace() {
  const onSaved = vi.fn();
  function Harness({
    allowed = true,
    canManage = true,
    editingId = null,
  }: {
    allowed?: boolean;
    canManage?: boolean;
    editingId?: string | null;
  }) {
    const { newAuthForm, handleNewAuthFieldChange } = useAuthorizationForm();
    const { isCreatingAuth, saveAuthorization } = useAuthorizationMutations();
    const props: ComponentProps<typeof AuthorizationsPage> = {
      darkMode: false,
      pdfViewingAllowed: allowed,
      canManageAuthorizations: canManage,
      canDeleteAuthorizations: false,
      isLoadingAuths: false,
      authsError: null,
      dateRange: "all",
      setDateRange: noop,
      selectedFacility: "All",
      setSelectedFacility: noop,
      facilities: ["Test Facility"],
      selectedInsurance: "All",
      setSelectedInsurance: noop,
      insurances: ["Test Payer", "Other Payer"],
      selectedLoc: "All",
      setSelectedLoc: noop,
      selectedWorkQueue: "All",
      setSelectedWorkQueue: noop,
      onClearFilters: noop,
      workflowViewMode: "relaxed",
      filteredData: [],
      workflowFocus: null,
      onClearWorkflowFocus: noop,
      showAddAuthForm: true,
      viewingAuth: null,
      editingAuthId: editingId,
      newAuthForm,
      isCreatingAuth,
      registeredFacilities: ["Test Facility"],
      registeredInsurances: ["Test Payer", "Other Payer"],
      registeredWebPortals: [],
      authEvents: [],
      authEventsError: null,
      isLoadingAuthEvents: false,
      isSavingAuthEvent: false,
      editingAuthEventId: null,
      confirmingDeleteAuthEventId: null,
      deletingAuthId: null,
      timelineEventForm: {
        eventDate: "",
        eventTime: "",
        eventType: "",
        outcome: "",
        notes: "",
        requestedDays: "",
        approvedDays: "",
        authStartDate: "",
        authEndDate: "",
        reviewDueDate: "",
      },
      onShowAddAuthForm: noop,
      onCancelAuthForm: noop,
      onCloseViewAuth: noop,
      detailsReturnPage: "authorizations",
      onOpenAuthorizationList: noop,
      onStartLocChangeAuthorization: noop,
      onFieldChange: handleNewAuthFieldChange,
      onSubmitAuth: async (event) => {
        event.preventDefault();
        if (!allowed || !canManage || newAuthForm.payerReviewRequired) return;
        onSaved(
          await saveAuthorization({
            editingAuthId: editingId,
            form: newAuthForm,
          })
        );
      },
      onViewAuth: noop,
      onEditAuth: noop,
      onManageDenialFollowUp: noop,
      onDeleteAuth: noop,
      onVoidAuth: noop,
      onTimelineEventFieldChange: noop,
      onAddTimelineEvent: noop,
      onAddTimelineEventAndReturn: noop,
      onStartEditTimelineEvent: noop,
      onCancelEditTimelineEvent: noop,
      onUpdateTimelineEvent: noop,
      onUpdateTimelineEventAndReturn: noop,
      onStartDeleteTimelineEvent: noop,
      onCancelDeleteTimelineEvent: noop,
      onConfirmDeleteTimelineEvent: noop,
      onStartContinuedStay: noop,
    };
    return <AuthorizationsPage {...props} />;
  }
  const view = render(<Harness />);
  return {
    onSaved,
    update: (props: ComponentProps<typeof Harness>) =>
      view.rerender(<Harness {...props} />),
  };
}

function upload() {
  const file = new File(["%PDF-1.4"], "synthetic.pdf", {
    type: "application/pdf",
  });
  fireEvent.change(screen.getByLabelText("PDF file"), {
    target: { files: [file] },
  });
  fireEvent.click(screen.getByRole("button", { name: "Review PDF" }));
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("PDF authorization acceptance", () => {
  it("requires explicit review, payer confirmation and a separate save through the actual API clients", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(json(preview));
    const { onSaved } = renderWorkspace();
    fireEvent.change(screen.getByLabelText("Insurance"), {
      target: { value: "Test Payer" },
    });
    fireEvent.change(screen.getByLabelText("Member ID"), {
      target: { value: "OLD-MEMBER" },
    });
    fireEvent.change(screen.getByLabelText("Group Number"), {
      target: { value: "OLD-GROUP" },
    });
    fireEvent.change(screen.getByLabelText("Days Requested"), {
      target: { value: "5" },
    });
    upload();
    const review = within(
      await screen.findByRole("region", { name: "Review PDF intake" })
    );
    const identifierButton = review.getByRole("button", {
      name: "Use behavioral health identifiers",
    });

    fireEvent.click(identifierButton);

    expect(identifierButton).toHaveAttribute("aria-pressed", "true");

    fireEvent.change(review.getByLabelText("Admission Date"), {
      target: { value: "2026-03-06" },
    });

    expect(identifierButton).toHaveAttribute("aria-pressed", "true");

    expect(review.getByLabelText("Behavioral Health Member ID")).toHaveValue(
      "BH-001"
    );

    expect(review.getByLabelText("Behavioral Health Group Number")).toHaveValue(
      "BH-GROUP"
    );

    const apply = review.getByRole("button", {
      name: "Apply to authorization",
    });

    expect(apply).toBeEnabled();

    fireEvent.click(apply);
    expect(authenticatedFetch).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Member ID")).toHaveValue("BH-001");
    expect(screen.getByLabelText("Auth End Date")).toHaveValue("2026-03-10");
    expect(screen.getByLabelText("Auth Start Date")).toBeDisabled();
    expect(screen.getByLabelText("Auth Start Date")).toHaveValue("2026-03-06");
    expect(screen.getByLabelText("Review Due Date")).toBeDisabled();
    expect(screen.getByLabelText("Review Due Date")).toHaveValue("2026-03-10");
    const form = within(
      screen.getByRole("form", { name: "Authorization form" })
    );
    const save = form.getByRole("button", { name: "Add Authorization" });
    expect(save).toBeDisabled();
    fireEvent.submit(screen.getByRole("form", { name: "Authorization form" }));
    expect(authenticatedFetch).toHaveBeenCalledTimes(1);
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm payer details reviewed" })
    );
    expect(save).toBeEnabled();
    vi.mocked(authenticatedFetch).mockImplementationOnce(
      async (_input, init) => {
        const payload = JSON.parse(String(init?.body));
        expect(payload).toMatchObject({
          client_name: "Extracted Synthetic Patient",
          facility: "Test Facility",
          insurance: "Other Payer",
          member_id: "BH-001",
          group_number: "BH-GROUP",
          date_of_birth: "1990-01-02",
          insurance_phone: "555-111-2222 ext. 9",
          admission_date: "2026-03-06",
          auth_start_date: "2026-03-06",
          auth_end_date: "2026-03-10",
          requested_days: 5,
        });
        expect(payload).not.toHaveProperty("combined_text");
        expect(payload).not.toHaveProperty("payerReviewRequired");
        return json({ ...payload, id: 123 });
      }
    );
    fireEvent.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(authenticatedFetch).toHaveBeenCalledTimes(2);
    expect(vi.mocked(authenticatedFetch).mock.calls[1][0]).toBe("/api/auths");
  });

  it("honors page-level access loss and requires a fresh import after restoration", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(json(preview));
    const { update } = renderWorkspace();
    upload();
    await screen.findByRole("region", { name: "Review PDF intake" });
    update({ allowed: false });
    expect(screen.queryByLabelText("PDF file")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Review PDF intake" })
    ).not.toBeInTheDocument();
    update({ allowed: true });
    expect(screen.getByRole("button", { name: "Review PDF" })).toBeDisabled();
    update({ editingId: "1" });
    expect(screen.queryByLabelText("PDF file")).not.toBeInTheDocument();
    update({ canManage: false });
    expect(
      screen.queryByRole("form", { name: "Authorization form" })
    ).not.toBeInTheDocument();
    expect(authenticatedFetch).toHaveBeenCalledTimes(1);
  });
});
