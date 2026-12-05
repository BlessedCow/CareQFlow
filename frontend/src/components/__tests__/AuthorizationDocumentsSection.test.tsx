import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthorizationDocumentsSection } from "../AuthorizationDocumentsSection";
import {
  deleteAuthDocument,
  downloadAuthDocument,
  fetchAuthDocuments,
  uploadAuthDocument,
  type AuthDocumentRecord,
} from "../../api/authDocuments";

vi.mock("../../api/authDocuments", () => ({
  fetchAuthDocuments: vi.fn(),
  uploadAuthDocument: vi.fn(),
  deleteAuthDocument: vi.fn(),
  downloadAuthDocument: vi.fn(),
}));

const record: AuthDocumentRecord = {
  id: 5,
  auth_id: 1,
  document_type: "approval_letter",
  original_filename: "sample.pdf",
  content_type: "application/pdf",
  file_size_bytes: 1024,
  created_at: "2026-12-01T12:00:00Z",
  updated_at: "2026-12-01T12:00:00Z",
};

function workspace(authId = "1", canManage = true) {
  return (
    <AuthorizationDocumentsSection
      authId={authId}
      canManage={canManage}
      darkMode={false}
    />
  );
}

function selectFile(
  file = new File(["%PDF-1.7"], "new.pdf", { type: "application/pdf" })
) {
  fireEvent.change(screen.getByLabelText("PDF Document"), {
    target: { files: [file] },
  });
  return file;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(fetchAuthDocuments).mockResolvedValue([record]);
  vi.mocked(uploadAuthDocument).mockResolvedValue(record);
  vi.mocked(deleteAuthDocument).mockResolvedValue(undefined);
  vi.mocked(downloadAuthDocument).mockResolvedValue(undefined);
});

describe("AuthorizationDocumentsSection", () => {
  it("displays document metadata and allows read-only downloads without mutation controls", async () => {
    render(workspace("1", false));
    expect(await screen.findByText("sample.pdf")).toBeInTheDocument();
    expect(screen.getByText(/Approval Letter · 1.0 KB/)).toBeInTheDocument();
    expect(screen.queryByLabelText("PDF Document")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Delete sample.pdf" })
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Download sample.pdf" })
    );
    await waitFor(() =>
      expect(downloadAuthDocument).toHaveBeenCalledWith(
        "1",
        record,
        expect.any(AbortSignal)
      )
    );
  });

  it("uploads the selected PDF and type once and reloads the list", async () => {
    const pending = deferred<AuthDocumentRecord>();
    vi.mocked(uploadAuthDocument).mockReturnValueOnce(pending.promise);
    render(workspace());
    await screen.findByText("sample.pdf");
    const file = selectFile();
    fireEvent.change(screen.getByLabelText("Document Type"), {
      target: { value: "denial_letter" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Upload PDF" }));
    expect(screen.getByRole("button", { name: "Uploading..." })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Uploading..." }));
    expect(uploadAuthDocument).toHaveBeenCalledTimes(1);
    expect(uploadAuthDocument).toHaveBeenCalledWith("1", "denial_letter", file);
    vi.mocked(fetchAuthDocuments).mockResolvedValue([
      record,
      {
        ...record,
        id: 6,
        original_filename: "new.pdf",
        document_type: "denial_letter",
      },
    ]);
    await act(async () => pending.resolve(record));
    expect(await screen.findByText("new.pdf")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Upload PDF" })).toBeDisabled();
  });

  it("rejects non-PDF, empty and oversized files without making an upload request", async () => {
    render(workspace());
    await screen.findByText("sample.pdf");
    selectFile(new File(["abc"], "sample.txt", { type: "text/plain" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Only PDF");
    selectFile(new File([], "empty.pdf", { type: "application/pdf" }));
    expect(screen.getByRole("alert")).toHaveTextContent("empty");
    const large = new File(["%PDF"], "large.pdf", { type: "application/pdf" });
    Object.defineProperty(large, "size", { value: 10 * 1024 * 1024 + 1 });
    selectFile(large);
    expect(screen.getByRole("alert")).toHaveTextContent("10 MiB");
    expect(screen.getByRole("button", { name: "Upload PDF" })).toBeDisabled();
    expect(uploadAuthDocument).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("requires explicit deletion confirmation and refreshes after deletion", async () => {
    render(workspace());
    await screen.findByText("sample.pdf");
    fireEvent.click(screen.getByRole("button", { name: "Delete sample.pdf" }));
    expect(deleteAuthDocument).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel deletion" }));
    expect(deleteAuthDocument).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete sample.pdf" }));
    vi.mocked(fetchAuthDocuments).mockResolvedValue([]);
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm delete document" })
    );
    expect(
      await screen.findByText("No authorization documents uploaded yet.")
    ).toBeInTheDocument();
    expect(deleteAuthDocument).toHaveBeenCalledExactlyOnceWith("1", 5);
  });

  it("requires refresh after an unconfirmed write and does not retry automatically", async () => {
    vi.mocked(uploadAuthDocument).mockRejectedValueOnce(
      new Error("Network failure")
    );
    render(workspace());
    await screen.findByText("sample.pdf");
    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Upload PDF" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "could not be confirmed"
    );
    expect(screen.getByLabelText("PDF Document")).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Delete sample.pdf" })
    ).toBeDisabled();
    expect(uploadAuthDocument).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Refresh documents" }));
    await waitFor(() =>
      expect(screen.getByLabelText("PDF Document")).toBeEnabled()
    );
    expect(uploadAuthDocument).toHaveBeenCalledTimes(1);
  });

  it("offers retry when document loading fails", async () => {
    vi.mocked(fetchAuthDocuments).mockRejectedValueOnce(
      new Error("Load failure")
    );
    render(workspace());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to load"
    );
    expect(
      screen.queryByText("No authorization documents uploaded yet.")
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh documents" }));
    expect(await screen.findByText("sample.pdf")).toBeInTheDocument();
  });

  it("does not display late responses from another authorization", async () => {
    const pending = deferred<AuthDocumentRecord[]>();
    vi.mocked(fetchAuthDocuments)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce([
        { ...record, auth_id: 2, original_filename: "other.pdf" },
      ]);
    const { rerender } = render(workspace());
    const signal = vi.mocked(fetchAuthDocuments).mock.calls[0][1];
    rerender(workspace("2"));
    expect(signal?.aborted).toBe(true);
    expect(await screen.findByText("other.pdf")).toBeInTheDocument();
    await act(async () => pending.resolve([record]));
    expect(screen.queryByText("sample.pdf")).not.toBeInTheDocument();
  });

  it("clears drafts and pending confirmation when management permission is removed", async () => {
    const { rerender } = render(workspace());
    await screen.findByText("sample.pdf");
    selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Delete sample.pdf" }));
    rerender(workspace("1", false));
    expect(
      screen.queryByRole("button", { name: "Confirm delete document" })
    ).not.toBeInTheDocument();
    rerender(workspace());
    expect(screen.getByRole("button", { name: "Upload PDF" })).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Confirm delete document" })
    ).not.toBeInTheDocument();
  });

  it("cancels an unfinished download when leaving the authorization", async () => {
    const pending = deferred<void>();
    vi.mocked(downloadAuthDocument).mockReturnValueOnce(pending.promise);
    const { unmount } = render(workspace());
    await screen.findByText("sample.pdf");
    fireEvent.click(
      screen.getByRole("button", { name: "Download sample.pdf" })
    );
    const signal = vi.mocked(downloadAuthDocument).mock.calls[0][2];
    unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => pending.resolve(undefined));
  });
});
