import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchAssessmentPdf,
  type AssessmentDocumentRecord,
} from "../../api/assessmentDocuments";
import { AssessmentPdfViewer } from "../authorizations/AssessmentPdfViewer";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  getDocument: vi.fn(),
  destroy: vi.fn(),
  destroyWorker: vi.fn(),
  terminate: vi.fn(),
  getPage: vi.fn(),
  getViewport: vi.fn(),
  renderPage: vi.fn(),
  cancel: vi.fn(),
  cleanupPage: vi.fn(),
}));
vi.mock("pdfjs-dist", () => ({
  PDFWorker: { create: mocks.create },
  getDocument: mocks.getDocument,
  VerbosityLevel: { ERRORS: 0 },
}));
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url&no-inline", () => ({
  default: "/assets/pdf.worker.mjs",
}));
vi.mock("../../api/assessmentDocuments", () => ({
  fetchAssessmentPdf: vi.fn(),
}));
class PreviewWorker extends EventTarget {
  terminate() {
    mocks.terminate();
  }
}
const record: AssessmentDocumentRecord = {
  id: 5,
  auth_id: 42,
  assessment_id: 7,
  original_filename: "sample.pdf",
  document_type: "clinical_assessment",
  content_type: "application/pdf",
  file_size_bytes: 5,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
};
const fetchPdf = vi.mocked(fetchAssessmentPdf);
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}
const page = {
  getViewport: mocks.getViewport,
  render: mocks.renderPage,
  cleanup: mocks.cleanupPage,
};
function show() {
  return render(
    <AssessmentPdfViewer
      authId="42"
      record={record}
      onClose={vi.fn()}
      returnFocus={null}
    />
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("Worker", PreviewWorker);
  fetchPdf.mockResolvedValue(new Uint8Array([37, 80, 68, 70, 45]));
  mocks.create.mockReturnValue({ destroy: mocks.destroyWorker });
  mocks.destroy.mockResolvedValue(undefined);
  mocks.getDocument.mockReturnValue({
    promise: Promise.resolve({ numPages: 2, getPage: mocks.getPage }),
    destroy: mocks.destroy,
  });
  mocks.getPage.mockResolvedValue(page);
  mocks.getViewport.mockImplementation(({ scale }: { scale: number }) => ({
    width: 600 * scale,
    height: 800 * scale,
  }));
  mocks.renderPage.mockReturnValue({
    promise: Promise.resolve(),
    cancel: mocks.cancel,
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Assessment PDF viewer", () => {
  it("loads bytes with the restricted options and renders only the selected page", async () => {
    const view = show();
    await screen.findByText("Page 1 of 2");
    await waitFor(() =>
      expect(screen.getByLabelText("PDF page 1")).toBeVisible()
    );
    expect(fetchPdf).toHaveBeenCalledExactlyOnceWith(
      "42",
      7,
      record,
      expect.any(AbortSignal)
    );
    expect(mocks.create).toHaveBeenCalledWith({
      port: expect.any(PreviewWorker),
    });
    expect(mocks.getDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        worker: expect.any(Object),
        enableXfa: false,
        useWasm: false,
        useWorkerFetch: false,
        stopAtErrors: true,
        disableRange: true,
        disableStream: true,
        disableAutoFetch: true,
      })
    );
    expect(mocks.getDocument.mock.calls[0][0]).not.toHaveProperty("url");
    expect(mocks.getPage).toHaveBeenCalledExactlyOnceWith(1);
    expect(
      screen.queryByRole("button", { name: /download|print/i })
    ).not.toBeInTheDocument();
    expect(view.container.querySelector("iframe, object, embed, a")).toBeNull();
    const old = screen.getByLabelText("PDF page 1") as HTMLCanvasElement;
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() =>
      expect(screen.getByLabelText("PDF page 2")).toBeVisible()
    );
    expect(old.width).toBe(0);
    expect(old.height).toBe(0);
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Zoom"), {
      target: { value: "1.5" },
    });
    await waitFor(() =>
      expect(
        (screen.getByLabelText("PDF page 2") as HTMLCanvasElement).width
      ).toBe(900)
    );
    expect(fetchPdf).toHaveBeenCalledTimes(1);
    view.unmount();
    await waitFor(() => expect(mocks.terminate).toHaveBeenCalledTimes(1));
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
    expect(mocks.destroyWorker).toHaveBeenCalledTimes(1);
  });
  it("clears late PDF bytes and terminates the worker after the viewer closes during retrieval", async () => {
    const pending = deferred<Uint8Array>();
    fetchPdf.mockReturnValueOnce(pending.promise);
    const view = show();
    await waitFor(() => expect(fetchPdf).toHaveBeenCalledTimes(1));
    const signal = fetchPdf.mock.calls[0][3];
    view.unmount();
    expect(signal?.aborted).toBe(true);
    const bytes = new Uint8Array([37, 80, 68, 70, 45]);
    await act(async () => {
      pending.resolve(bytes);
    });
    expect(bytes.every((value) => value === 0)).toBe(true);
    expect(mocks.getDocument).not.toHaveBeenCalled();
    expect(mocks.terminate).toHaveBeenCalledTimes(1);
  });
  it("rejects excessive page counts without rendering any page", async () => {
    mocks.getDocument.mockReturnValueOnce({
      promise: Promise.resolve({ numPages: 501, getPage: mocks.getPage }),
      destroy: mocks.destroy,
    });
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to display this PDF securely"
    );
    expect(mocks.getPage).not.toHaveBeenCalled();
    await waitFor(() => expect(mocks.terminate).toHaveBeenCalledTimes(1));
  });
  it("fails closed on retrieval errors without exposing exception details", async () => {
    fetchPdf.mockRejectedValueOnce(new Error("internal-document-secret"));
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to display this PDF securely"
    );
    expect(
      screen.queryByText(/internal-document-secret/)
    ).not.toBeInTheDocument();
    expect(mocks.getDocument).not.toHaveBeenCalled();
    expect(mocks.terminate).toHaveBeenCalledTimes(1);
  });
  it("cancels unfinished rendering and clears the canvas when closed", async () => {
    const pending = deferred<void>();
    mocks.renderPage.mockReturnValueOnce({
      promise: pending.promise,
      cancel: mocks.cancel,
    });
    const view = show();
    await waitFor(() => expect(mocks.renderPage).toHaveBeenCalledTimes(1));
    const canvas = screen.getByLabelText("PDF page 1") as HTMLCanvasElement;
    expect(canvas).not.toBeVisible();
    view.unmount();
    expect(mocks.cancel).toHaveBeenCalledTimes(1);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
    await act(async () => {
      pending.resolve(undefined);
    });
    await waitFor(() => expect(mocks.terminate).toHaveBeenCalledTimes(1));
  });
  it("fails closed if the dedicated worker emits an error", async () => {
    const pending = deferred<Uint8Array>();
    fetchPdf.mockReturnValueOnce(pending.promise);
    show();
    await waitFor(() => expect(fetchPdf).toHaveBeenCalledTimes(1));
    const worker = mocks.create.mock.calls[0][0].port as PreviewWorker;
    act(() => {
      worker.dispatchEvent(new Event("error"));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to display this PDF securely"
    );
    expect(fetchPdf.mock.calls[0][3]?.aborted).toBe(true);
    expect(mocks.terminate).toHaveBeenCalledTimes(1);
    const late = new Uint8Array([37, 80, 68, 70, 45]);
    await act(async () => {
      pending.resolve(late);
    });
    expect(late.every((value) => value === 0)).toBe(true);
    expect(mocks.getDocument).not.toHaveBeenCalled();
  });
  it("rejects a password-protected PDF without requesting credentials", async () => {
    const pending = deferred<unknown>();
    const task = {
      promise: pending.promise,
      destroy: mocks.destroy,
      onPassword: () => {},
    };
    mocks.getDocument.mockReturnValueOnce(task);
    show();
    await waitFor(() => expect(mocks.getDocument).toHaveBeenCalledTimes(1));
    act(() => {
      task.onPassword();
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to display this PDF securely"
    );
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(mocks.getPage).not.toHaveBeenCalled();
    await waitFor(() => expect(mocks.terminate).toHaveBeenCalledTimes(1));
    await act(async () => {
      pending.resolve({ numPages: 1, getPage: mocks.getPage });
    });
    expect(mocks.getPage).not.toHaveBeenCalled();
  });
  it("rejects nonfinite page dimensions before allocating a rendering canvas", async () => {
    mocks.getViewport.mockReturnValueOnce({ width: Infinity, height: 800 });
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to display this PDF securely"
    );
    expect(mocks.renderPage).not.toHaveBeenCalled();
    await waitFor(() => expect(mocks.terminate).toHaveBeenCalledTimes(1));
  });
  it("scales an oversized page down to the configured canvas limits", async () => {
    mocks.getViewport.mockImplementation(({ scale }: { scale: number }) => ({
      width: 12000 * scale,
      height: 6000 * scale,
    }));
    show();
    await waitFor(() =>
      expect(screen.getByLabelText("PDF page 1")).toBeVisible()
    );
    const canvas = screen.getByLabelText("PDF page 1") as HTMLCanvasElement;
    expect(canvas.width).toBe(4096);
    expect(canvas.height).toBe(2048);
    expect(canvas.width * canvas.height).toBeLessThanOrEqual(8 * 1024 * 1024);
  });
  it("terminates the worker even if PDF.js destruction does not resolve", async () => {
    const pending = deferred<void>();
    mocks.destroy.mockReturnValueOnce(pending.promise);
    const view = show();
    await waitFor(() =>
      expect(screen.getByLabelText("PDF page 1")).toBeVisible()
    );

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      view.unmount();
      expect(mocks.destroy).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(999);
      });
      expect(mocks.terminate).not.toHaveBeenCalled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(mocks.terminate).toHaveBeenCalledTimes(1);

      await act(async () => {
        pending.resolve(undefined);
      });
      expect(mocks.terminate).toHaveBeenCalledTimes(1);
      expect(mocks.destroyWorker).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
