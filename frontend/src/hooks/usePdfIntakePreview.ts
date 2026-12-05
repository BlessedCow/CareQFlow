import { useCallback, useLayoutEffect, useRef, useState } from "react";

import { previewPdfIntake, type PdfIntakePreview } from "../api/pdfIntake";

interface PdfIntakePreviewState {
  selectedFile: File | null;
  preview: PdfIntakePreview | null;
  isLoading: boolean;
  error: string | null;
}

const INITIAL_PDF_INTAKE_STATE: PdfIntakePreviewState = {
  selectedFile: null,
  preview: null,
  isLoading: false,
  error: null,
};

const PDF_PREVIEW_TIMEOUT_MS = 60_000;

export function usePdfIntakePreview(enabled = true) {
  const [state, setState] = useState<PdfIntakePreviewState>(
    INITIAL_PDF_INTAKE_STATE
  );
  const enabledRef = useRef(enabled);
  const selectedFileRef = useRef<File | null>(null);
  const activeRequest = useRef<{
    controller: AbortController;
    timeout: ReturnType<typeof setTimeout>;
  } | null>(null);

  const cancelActiveRequest = useCallback(() => {
    const request = activeRequest.current;
    activeRequest.current = null;
    if (request) {
      clearTimeout(request.timeout);
      request.controller.abort();
    }
  }, []);

  useLayoutEffect(() => {
    enabledRef.current = enabled;
    if (!enabled) {
      cancelActiveRequest();
      selectedFileRef.current = null;
      setState(INITIAL_PDF_INTAKE_STATE);
    }
    return () => {
      enabledRef.current = false;
      cancelActiveRequest();
      selectedFileRef.current = null;
    };
  }, [enabled, cancelActiveRequest]);

  const clearPdfIntake = useCallback(() => {
    cancelActiveRequest();
    selectedFileRef.current = null;
    setState(INITIAL_PDF_INTAKE_STATE);
  }, [cancelActiveRequest]);

  const selectPdf = useCallback(
    (file: File | null) => {
      if (!enabledRef.current) return;
      cancelActiveRequest();
      selectedFileRef.current = file;
      setState({ ...INITIAL_PDF_INTAKE_STATE, selectedFile: file });
    },
    [cancelActiveRequest]
  );

  const requestPreview = useCallback(async () => {
    if (!enabledRef.current || activeRequest.current) return;

    const file = selectedFileRef.current;
    if (!file) {
      setState((current) => ({
        ...current,
        error: "Select a PDF before requesting a preview.",
      }));
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => {
      if (activeRequest.current?.controller !== controller) return;
      cancelActiveRequest();
      setState({
        ...INITIAL_PDF_INTAKE_STATE,
        selectedFile: file,
        error: "The PDF preview request timed out.",
      });
    }, PDF_PREVIEW_TIMEOUT_MS);
    activeRequest.current = { controller, timeout };
    setState({
      ...INITIAL_PDF_INTAKE_STATE,
      selectedFile: file,
      isLoading: true,
    });

    try {
      const preview = await previewPdfIntake(file, controller.signal);
      if (activeRequest.current?.controller !== controller) return;
      selectedFileRef.current = null;
      setState({ ...INITIAL_PDF_INTAKE_STATE, preview });
    } catch (error) {
      if (activeRequest.current?.controller !== controller) return;
      const accessDenied = error instanceof Error && error.name === "PdfIntakeAccessError";
      if (accessDenied) selectedFileRef.current = null;
      setState({
        ...INITIAL_PDF_INTAKE_STATE,
        selectedFile: accessDenied ? null : file,
        error:
          error instanceof Error
            ? error.message
            : "The PDF could not be processed.",
      });
    } finally {
      if (activeRequest.current?.controller === controller) {
        clearTimeout(timeout);
        activeRequest.current = null;
      }
    }
  }, [cancelActiveRequest]);

  const visibleState = enabled ? state : INITIAL_PDF_INTAKE_STATE;
  return {
    selectedPdfFile: visibleState.selectedFile,
    pdfIntakePreview: visibleState.preview,
    isLoadingPdfPreview: visibleState.isLoading,
    pdfIntakeError: visibleState.error,
    selectPdf,
    requestPreview,
    clearPdfIntake,
  };
}
