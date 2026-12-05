import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  PDFWorker,
  RenderTask,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url&no-inline";
import {
  fetchAssessmentPdf,
  type AssessmentDocumentRecord,
} from "../../api/assessmentDocuments";
import { Button } from "../ui/Button";
import { Notice } from "../ui/Notice";
import { AssessmentDialog } from "./AssessmentDialog";

const MAX_PAGES = 500;
const MAX_CANVAS_EDGE = 4096;
const MAX_CANVAS_PIXELS = 8 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 32 * 1024 * 1024;
const TIMEOUT_MS = 30_000;
const ZOOM_LEVELS = [0.75, 1, 1.25, 1.5, 2] as const;

interface ViewerProps {
  authId: string;
  record: AssessmentDocumentRecord;
  onClose: () => void;
  returnFocus: HTMLElement | null;
}

type ViewerState =
  | { status: "loading" }
  | { status: "ready"; pdf: PDFDocumentProxy }
  | { status: "error" };

function clearBytes(bytes: Uint8Array | undefined) {
  // PDF.js can transfer ownership of the buffer to the worker.
  if (bytes && bytes.byteLength > 0) bytes.fill(0);
}

export function AssessmentPdfViewer({
  authId,
  record,
  onClose,
  returnFocus,
}: ViewerProps) {
  const [state, setState] = useState<ViewerState>({ status: "loading" });
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const disposeRef = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    const controller = new AbortController();
    let disposed = false;
    let nativeWorker: Worker | undefined;
    let pdfWorker: PDFWorker | undefined;
    let task: PDFDocumentLoadingTask | undefined;
    let bytes: Uint8Array | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function dispose() {
      if (disposed) return;
      disposed = true;
      controller.abort();
      clearTimeout(timer);
      clearBytes(bytes);
      bytes = undefined;
      const worker = nativeWorker;
      const proxy = pdfWorker;
      const loading = task;
      nativeWorker = undefined;
      pdfWorker = undefined;
      task = undefined;
      // Allow PDF.js to release its resources, but don't leave a stalled worker alive.
      let stopped = false;
      function stopWorker() {
        if (stopped) return;
        stopped = true;
        try {
          proxy?.destroy();
        } catch {
          /* Worker termination still runs. */
        } finally {
          worker?.terminate();
        }
      }
      if (loading) {
        const deadline = setTimeout(stopWorker, 1000);
        void loading
          .destroy()
          .catch(() => undefined)
          .finally(() => {
            clearTimeout(deadline);
            stopWorker();
          });
      } else {
        stopWorker();
      }
    }

    function fail() {
      if (disposed) return;
      setState({ status: "error" });
      dispose();
    }

    disposeRef.current = dispose;
    setState({ status: "loading" });
    setPage(1);
    setZoom(1);
    timer = setTimeout(fail, TIMEOUT_MS);

    async function load() {
      try {
        const pdfjs = await import("pdfjs-dist");
        if (disposed) return;
        const url = new URL(workerUrl, window.location.href);
        if (
          url.origin !== window.location.origin ||
          !["http:", "https:"].includes(url.protocol)
        )
          throw new Error("Invalid PDF worker origin");
        nativeWorker = new Worker(url, { type: "module" });
        nativeWorker.addEventListener("error", fail, {
          signal: controller.signal,
        });
        nativeWorker.addEventListener("messageerror", fail, {
          signal: controller.signal,
        });
        // Use a caller-owned worker; never fall back to parsing on the UI thread.
        pdfWorker = pdfjs.PDFWorker.create({ port: nativeWorker });
        const received = await fetchAssessmentPdf(
          authId,
          record.assessment_id,
          record,
          controller.signal
        );
        if (disposed) {
          clearBytes(received);
          return;
        }
        bytes = received;
        task = pdfjs.getDocument({
          data: bytes,
          worker: pdfWorker,
          verbosity: pdfjs.VerbosityLevel.ERRORS,
          enableXfa: false,
          useWasm: false,
          useWorkerFetch: false,
          disableRange: true,
          disableStream: true,
          disableAutoFetch: true,
          stopAtErrors: true,
          maxImageSize: MAX_IMAGE_PIXELS,
          canvasMaxAreaInBytes: MAX_CANVAS_PIXELS * 4,
          disableWorkerRendering: true,
          isImageDecoderSupported: false,
        });
        // No scripting, form editing, link or attachment layer is initialized.
        task.onPassword = fail;
        const pdf = await task.promise;
        if (disposed) return;
        clearBytes(bytes);
        bytes = undefined;
        if (
          !Number.isSafeInteger(pdf.numPages) ||
          pdf.numPages < 1 ||
          pdf.numPages > MAX_PAGES
        )
          throw new Error("Unsupported PDF page count");
        clearTimeout(timer);
        setState({ status: "ready", pdf });
      } catch {
        fail();
      }
    }
    void load();
    return () => {
      disposeRef.current = null;
      dispose();
    };
  }, [authId, record]);

  const failPage = useCallback(() => {
    disposeRef.current?.();
    setState({ status: "error" });
  }, []);

  return (
    <AssessmentDialog
      title="View supporting PDF"
      busy={false}
      onClose={onClose}
      returnFocus={returnFocus}
      wide
    >
      <div className="space-y-3 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 break-all text-sm font-medium">
            {record.original_filename}
          </p>
          <Button onClick={onClose}>Close viewer</Button>
        </div>
        {state.status === "loading" && (
          <Notice>Loading supporting PDF...</Notice>
        )}
        {state.status === "error" && (
          <Notice tone="danger">
            Unable to display this PDF securely. The stored document has not
            been changed. Close the viewer and retry, or contact your
            administrator.
          </Notice>
        )}
        {state.status === "ready" && (
          <>
            <div
              className="flex flex-wrap items-center gap-2"
              aria-label="PDF page controls"
            >
              <Button
                disabled={page <= 1}
                onClick={() => setPage((value) => value - 1)}
              >
                Previous page
              </Button>
              <span className="text-sm tabular-nums" aria-live="polite">
                Page {page} of {state.pdf.numPages}
              </span>
              <Button
                disabled={page >= state.pdf.numPages}
                onClick={() => setPage((value) => value + 1)}
              >
                Next page
              </Button>
              <label className="ml-auto flex items-center gap-2 text-sm">
                Zoom
                <select
                  value={zoom}
                  onChange={(event) => setZoom(Number(event.target.value))}
                  className="rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border)] bg-[var(--cqf-surface)] px-2 py-1"
                >
                  {ZOOM_LEVELS.map((value) => (
                    <option key={value} value={value}>
                      {Math.round(value * 100)}%
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="text-xs text-[color:var(--cqf-text-secondary)]">
              Read-only preview. Complex forms, fonts or very large images may
              not display completely.
            </p>
            <PdfPage
              key={`${page}:${zoom}`}
              pdf={state.pdf}
              page={page}
              zoom={zoom}
              onFailure={failPage}
            />
          </>
        )}
      </div>
    </AssessmentDialog>
  );
}

function PdfPage({
  pdf,
  page,
  zoom,
  onFailure,
}: {
  pdf: PDFDocumentProxy;
  page: number;
  zoom: number;
  onFailure: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let renderTask: RenderTask | undefined;
    let loadedPage:
      | Awaited<ReturnType<PDFDocumentProxy["getPage"]>>
      | undefined;
    function clearCanvas() {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
    function fail() {
      if (cancelled) return;
      cancelled = true;
      renderTask?.cancel();
      clearCanvas();
      onFailure();
    }
    const timer = setTimeout(fail, TIMEOUT_MS);
    async function render() {
      try {
        const currentPage = await pdf.getPage(page);
        if (cancelled || !canvas) return;
        loadedPage = currentPage;
        const original = currentPage.getViewport({ scale: zoom });
        if (
          !Number.isFinite(original.width) ||
          !Number.isFinite(original.height) ||
          original.width <= 0 ||
          original.height <= 0
        )
          throw new Error("Invalid PDF page size");
        const ratio = Math.min(
          1,
          MAX_CANVAS_EDGE / original.width,
          MAX_CANVAS_EDGE / original.height,
          Math.sqrt(MAX_CANVAS_PIXELS / (original.width * original.height))
        );
        const viewport = currentPage.getViewport({ scale: zoom * ratio });
        const width = Math.ceil(viewport.width);
        const height = Math.ceil(viewport.height);
        if (
          !Number.isSafeInteger(width) ||
          !Number.isSafeInteger(height) ||
          width < 1 ||
          height < 1 ||
          width > MAX_CANVAS_EDGE ||
          height > MAX_CANVAS_EDGE ||
          width * height > MAX_CANVAS_PIXELS
        )
          throw new Error("PDF page exceeds preview limits");
        canvas.width = width;
        canvas.height = height;
        renderTask = currentPage.render({
          canvas,
          viewport,
          background: "rgb(255,255,255)",
        });
        await renderTask.promise;
        if (!cancelled) {
          clearTimeout(timer);
          setReady(true);
        }
      } catch {
        fail();
      }
    }
    void render();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      renderTask?.cancel();
      clearCanvas();
      loadedPage?.cleanup();
    };
  }, [pdf, page, zoom, onFailure]);
  return (
    <div className="max-h-[65dvh] overflow-auto rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border)] bg-[var(--cqf-surface-subtle)] p-2">
      {!ready && <Notice>Rendering page...</Notice>}
      <canvas
        ref={canvasRef}
        hidden={!ready}
        aria-label={`PDF page ${page}`}
        className={ready ? "mx-auto block bg-white" : "hidden"}
      />
    </div>
  );
}
