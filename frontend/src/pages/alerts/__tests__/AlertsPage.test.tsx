import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../../../api/notes";
import { reviewQualityAlerts, type QualityAlert } from "../../../api/qualityAlerts";
import type { AuthRequest } from "../../../types/auth";
import type { CurrentUser } from "../../../api/security";
import { AlertsPage } from "../../AlertsPage";

vi.mock("../../../api/qualityAlerts", () => ({ reviewQualityAlerts: vi.fn(async () => []) }));
vi.mock("../../../api/notes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/notes")>()),
  fetchRegisteredNameReviews: vi.fn(), dismissRegisteredNameReview: vi.fn(), registerReviewedName: vi.fn(),
}));
const note = { created_at: "2026-12-01T12:00:00Z" };
const user = (role: string): CurrentUser => ({ id: 1, username: "owner@example.test", role, is_active: true, last_login_at: null, password_changed_at: "2026-01-01", must_change_password: false, mfa_enabled: true, walkthrough_status: "completed" });

describe("Administrative alerts workspace", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(api.fetchRegisteredNameReviews).mockResolvedValue({ notes: [], has_more: false });
    vi.mocked(reviewQualityAlerts).mockResolvedValue([]);
    vi.spyOn(window, "confirm").mockReturnValue(true);
  });
  afterEach(() => { vi.restoreAllMocks(); });
  it.each(["UR", "Read Only"])("does not mount or request alerts for %s", (role) => {
    render(<AlertsPage user={user(role)} registeredInsurances={[]} hasSystemAlerts onDraftStateChange={vi.fn()} />);
    expect(screen.queryByText("Pending system alerts")).not.toBeInTheDocument();
    expect(api.fetchRegisteredNameReviews).not.toHaveBeenCalled();
  });
  it("allows Admin to review and dismiss system-generated notes", async () => {
    vi.mocked(api.fetchRegisteredNameReviews).mockResolvedValueOnce({ notes: [{ id: 1, category: "facility", name: "Synthetic Clinic", created_at: note.created_at }], has_more: false });
    vi.mocked(api.dismissRegisteredNameReview).mockResolvedValue(undefined);
    const onAlertsChanged = vi.fn();
    render(<AlertsPage user={user("Admin")} registeredInsurances={[]} onDraftStateChange={vi.fn()}
      onAlertsChanged={onAlertsChanged} />);
    expect(await screen.findByText(/Synthetic Clinic is not registered/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save note" })).not.toBeInTheDocument();
    vi.mocked(window.confirm).mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss Note" }));
    expect(api.dismissRegisteredNameReview).not.toHaveBeenCalled();
    vi.mocked(window.confirm).mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss Note" }));
    await screen.findByText("No pending system alerts.");
    expect(api.dismissRegisteredNameReview).toHaveBeenCalledWith(1, expect.any(AbortSignal));
    expect(onAlertsChanged).toHaveBeenCalledTimes(1);
  });
  it.each(["facility", "insurance"] as const)("registers a pending %s only after confirmation", async (category) => {
    const alert = { id: 1, category, name: "Synthetic Organization", created_at: note.created_at };
    vi.mocked(api.fetchRegisteredNameReviews).mockResolvedValueOnce({ notes: [alert], has_more: false });
    vi.mocked(api.registerReviewedName).mockResolvedValue(undefined);
    const onAlertsChanged = vi.fn();
    const onRegisteredOptionsChanged = vi.fn();
    render(<AlertsPage user={user("Admin")} registeredInsurances={[]} onDraftStateChange={vi.fn()}
      hasSystemAlerts onAlertsChanged={onAlertsChanged} onRegisteredOptionsChanged={onRegisteredOptionsChanged} />);
    expect(screen.getByText("Pending system alerts")).toBeInTheDocument();
    const add = await screen.findByRole("button", { name: category === "facility" ? "Add Facility" : "Add Insurance" });
    expect(onAlertsChanged).not.toHaveBeenCalled();
    fireEvent.click(add);
    const confirmation = screen.getByRole("dialog", { name: "Confirm registration" });
    expect(within(confirmation).getByText(/Synthetic Organization/)).toBeInTheDocument();
    fireEvent.click(within(confirmation).getByRole("button", { name: "No" }));
    expect(api.registerReviewedName).not.toHaveBeenCalled();
    fireEvent.click(add);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Confirm registration" })).getByRole("button", { name: "Yes" }));
    await screen.findByText("No pending system alerts.");
    expect(api.registerReviewedName).toHaveBeenCalledWith(alert, expect.any(AbortSignal));
    expect(onAlertsChanged).toHaveBeenCalledTimes(1);
    expect(onRegisteredOptionsChanged).toHaveBeenCalledTimes(1);
  });

  it("warns about insurance variants before registration without registering automatically", async () => {
    const alert = { id: 1, category: "insurance" as const, name: "Example Blue Cross Blue Shield PA", created_at: note.created_at };
    vi.mocked(api.fetchRegisteredNameReviews).mockResolvedValue({ notes: [alert], has_more: false });
    render(<AlertsPage user={user("Admin")} registeredInsurances={["Example BCBS of PA"]} onDraftStateChange={vi.fn()} />);
    expect(await screen.findByText(/Possible duplicate insurance: Example BCBS of PA/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add Insurance" }));
    const dialog = screen.getByRole("dialog", { name: "Confirm registration" });
    expect(within(dialog).getByText(/Possible duplicate insurance: Example BCBS of PA/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "No" }));
    expect(api.registerReviewedName).not.toHaveBeenCalled();
  });
});

it("dismisses reviewed data quality alerts and restores them from the archive", async () => {
  vi.mocked(api.fetchRegisteredNameReviews).mockResolvedValue({ notes: [], has_more: false });
  const auth = { id: "1", patientId: "Synthetic Client", facility: "Example Facility" } as AuthRequest;
  const alert: QualityAlert = { key: "a".repeat(64), auth_id: 1, assessment_id: 2,
    issue: "Assessment date precedes date of birth", status: "active", reason: null,
    reviewed_by: null, reviewed_at: null };
  vi.mocked(reviewQualityAlerts).mockResolvedValueOnce([alert])
    .mockResolvedValueOnce([{ ...alert, status: "dismissed", reason: "reviewed_no_action" }])
    .mockResolvedValueOnce([alert]);
  const open = vi.fn();
  render(<AlertsPage user={user("Admin")} registeredInsurances={[]} onDraftStateChange={vi.fn()}
    onOpenAuthorization={open} authorizations={[auth]} />);
  const quality = within(screen.getByRole("region", { name: "Authorization data quality" }));
  expect(await quality.findByText(alert.issue)).toBeVisible();
  fireEvent.click(quality.getByRole("button", { name: "View assessments" }));
  expect(open).toHaveBeenCalledWith(auth, true);
  fireEvent.click(quality.getByRole("button", { name: "Dismiss" }));
  fireEvent.click(quality.getByRole("button", { name: "Confirm dismissal" }));
  await quality.findByText("No active authorization data quality alerts.");
  expect(reviewQualityAlerts).toHaveBeenCalledWith({ key: alert.key, action: "dismiss", reason: "reviewed_no_action" }, expect.any(AbortSignal));
  fireEvent.click(quality.getByRole("button", { name: "Archived" }));
  fireEvent.click(quality.getByRole("button", { name: "Restore" }));
  await quality.findByText("No archived authorization data quality alerts.");
  fireEvent.click(quality.getByRole("button", { name: "Active" }));
  expect(quality.getByText(alert.issue)).toBeVisible();
});

it("acknowledges and dismisses all visible alerts with one request and refreshes the indicator", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.mocked(api.fetchRegisteredNameReviews).mockResolvedValue({ notes: [], has_more: false });
  const items: QualityAlert[] = ["a", "b"].map((key, index) => ({
    key: key.repeat(64), auth_id: 1, assessment_id: index + 1, issue: "Example quality check",
    status: "active", reason: null, reviewed_by: null, reviewed_at: null,
  }));
  vi.mocked(reviewQualityAlerts).mockResolvedValueOnce(items)
    .mockResolvedValueOnce(items.map(row => ({ ...row, status: "acknowledged" })))
    .mockResolvedValueOnce(items.map(row => ({ ...row, status: "dismissed", reason: "reviewed_no_action" })));
  const changed = vi.fn();
  render(<AlertsPage user={user("Admin")} registeredInsurances={[]} onDraftStateChange={vi.fn()}
    onAlertsChanged={changed} />);
  const quality = within(screen.getByRole("region", { name: "Authorization data quality" }));
  fireEvent.click(await quality.findByRole("button", { name: "Acknowledge all" }));
  await quality.findByText("No active authorization data quality alerts.");
  expect(changed).toHaveBeenCalledTimes(1);
  fireEvent.click(quality.getByRole("button", { name: "Acknowledged" }));
  fireEvent.click(quality.getByRole("button", { name: "Dismiss all" }));
  fireEvent.click(quality.getByRole("button", { name: "Confirm bulk dismissal" }));
  await quality.findByText("No acknowledged authorization data quality alerts.");
  expect(reviewQualityAlerts).toHaveBeenCalledWith({ keys: items.map(row => row.key),
    action: "dismiss", reason: "reviewed_no_action" }, expect.any(AbortSignal));
  expect(changed).toHaveBeenCalledTimes(2);
  confirm.mockRestore();
});
