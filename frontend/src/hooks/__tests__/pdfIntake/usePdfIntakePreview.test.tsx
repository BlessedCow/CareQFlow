import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  previewPdfIntake,
  type PdfIntakePreview,
} from "../../../api/pdfIntake";
import { usePdfIntakePreview } from "../../usePdfIntakePreview";

vi.mock("../../../api/pdfIntake", () => ({ previewPdfIntake: vi.fn() }));

const preview: PdfIntakePreview = {
  template_id: "standard_vob_v1",
  template_matched: true,
  has_usable_text: true,
  facility: null,
  client_name: null,
  admit_date_range: null,
  date_of_birth: null,
  insurance: null,
  insurance_phone: null,
  authorization_phone: null,
  medical_member_id: null,
  medical_group_number: null,
  behavioral_health_member_id: null,
  behavioral_health_group_number: null,
};

function pdf(name = "synthetic.pdf") {
  return new File(["%PDF-1.4"], name, { type: "application/pdf" });
}

function deferred() {
  let resolve!: (value: PdfIntakePreview) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<PdfIntakePreview>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.mocked(previewPdfIntake).mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("PDF intake preview lifecycle", () => {
  it("blocks duplicate requests before the next render", async () => {
    const pending = deferred();
    vi.mocked(previewPdfIntake).mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => usePdfIntakePreview());
    const file = pdf();
    act(() => {
      result.current.selectPdf(file);
      void result.current.requestPreview();
      void result.current.requestPreview();
    });
    expect(previewPdfIntake).toHaveBeenCalledTimes(1);
    expect(vi.mocked(previewPdfIntake).mock.calls[0][0]).toBe(file);
    expect(result.current.isLoadingPdfPreview).toBe(true);
    await act(async () => pending.resolve(preview));
    expect(result.current.pdfIntakePreview).toEqual(preview);
    expect(result.current.selectedPdfFile).toBeNull();
    expect(result.current.isLoadingPdfPreview).toBe(false);
  });

  it("aborts clearing and ignores a late successful response", async () => {
    const pending = deferred();
    vi.mocked(previewPdfIntake).mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => usePdfIntakePreview());
    act(() => {
      result.current.selectPdf(pdf());
      void result.current.requestPreview();
    });
    const signal = vi.mocked(previewPdfIntake).mock.calls[0][1];
    act(() => result.current.clearPdfIntake());
    expect(signal?.aborted).toBe(true);
    await act(async () => pending.resolve(preview));
    expect(result.current.pdfIntakePreview).toBeNull();
    expect(result.current.selectedPdfFile).toBeNull();
    expect(result.current.pdfIntakeError).toBeNull();
    expect(result.current.isLoadingPdfPreview).toBe(false);
  });

  it("ignores a superseded request failure while a replacement is processing", async () => {
    const first = deferred();
    const second = deferred();
    vi.mocked(previewPdfIntake)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => usePdfIntakePreview());
    act(() => {
      result.current.selectPdf(pdf());
      void result.current.requestPreview();
    });
    const replacement = pdf("replacement.pdf");
    act(() => {
      result.current.selectPdf(replacement);
      void result.current.requestPreview();
    });
    expect(vi.mocked(previewPdfIntake).mock.calls[0][1]?.aborted).toBe(true);
    await act(async () => first.reject(new Error("Old request failed")));
    expect(result.current.isLoadingPdfPreview).toBe(true);
    expect(result.current.selectedPdfFile).toBe(replacement);
    expect(result.current.pdfIntakeError).toBeNull();
    await act(async () => second.resolve(preview));
    expect(result.current.pdfIntakePreview).toEqual(preview);
  });

  it("times out, retains the file for retry and ignores the timed-out result", async () => {
    vi.useFakeTimers();
    const pending = deferred();
    vi.mocked(previewPdfIntake)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(preview);
    const { result } = renderHook(() => usePdfIntakePreview());
    const file = pdf();
    act(() => {
      result.current.selectPdf(file);
      void result.current.requestPreview();
    });
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(vi.mocked(previewPdfIntake).mock.calls[0][1]?.aborted).toBe(true);
    expect(result.current.isLoadingPdfPreview).toBe(false);
    expect(result.current.pdfIntakeError).toBe(
      "The PDF preview request timed out."
    );
    expect(result.current.selectedPdfFile).toBe(file);
    await act(async () => result.current.requestPreview());
    expect(vi.mocked(previewPdfIntake).mock.calls[1][0]).toBe(file);
    await act(async () => pending.resolve({ ...preview, template_id: "old" }));
    expect(result.current.pdfIntakePreview).toEqual(preview);
    expect(result.current.pdfIntakeError).toBeNull();
  });

  it("aborts on unmount and clears the timeout", async () => {
    vi.useFakeTimers();
    const pending = deferred();
    vi.mocked(previewPdfIntake).mockReturnValueOnce(pending.promise);
    const { result, unmount } = renderHook(() => usePdfIntakePreview());
    act(() => {
      result.current.selectPdf(pdf());
      void result.current.requestPreview();
    });
    const signal = vi.mocked(previewPdfIntake).mock.calls[0][1];
    unmount();
    expect(signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => pending.reject(new Error("Aborted")));
  });

  it("does not send a request without a selected file", async () => {
    const { result } = renderHook(() => usePdfIntakePreview());
    await act(async () => result.current.requestPreview());
    expect(previewPdfIntake).not.toHaveBeenCalled();
    expect(result.current.pdfIntakeError).toBe(
      "Select a PDF before requesting a preview."
    );
  });

  it("aborts when intake permission is withdrawn and does not restore the file", async () => {
    const pending = deferred();
    vi.mocked(previewPdfIntake).mockReturnValueOnce(pending.promise);
    const { result, rerender } = renderHook(({ enabled }) => usePdfIntakePreview(enabled), {
      initialProps: { enabled: true },
    });
    act(() => {
      result.current.selectPdf(pdf());
      void result.current.requestPreview();
    });
    const signal = vi.mocked(previewPdfIntake).mock.calls[0][1];
    rerender({ enabled: false });
    expect(signal?.aborted).toBe(true);
    expect(result.current.selectedPdfFile).toBeNull();
    await act(async () => pending.resolve(preview));
    act(() => { result.current.selectPdf(pdf()); void result.current.requestPreview(); });
    expect(previewPdfIntake).toHaveBeenCalledTimes(1);
    rerender({ enabled: true });
    expect(result.current.pdfIntakePreview).toBeNull();
    expect(result.current.selectedPdfFile).toBeNull();
    expect(result.current.isLoadingPdfPreview).toBe(false);
  });

  it("discards a completed preview when access is withdrawn", async () => {
    vi.mocked(previewPdfIntake).mockResolvedValueOnce(preview);
    const { result, rerender } = renderHook(({ enabled }) => usePdfIntakePreview(enabled), {
      initialProps: { enabled: true },
    });
    act(() => result.current.selectPdf(pdf()));
    await act(async () => result.current.requestPreview());
    expect(result.current.pdfIntakePreview).toEqual(preview);
    rerender({ enabled: false });
    rerender({ enabled: true });
    expect(result.current.pdfIntakePreview).toBeNull();
  });

  it("discards the selected PDF after an access denial instead of retaining it for retry", async () => {
    const error = new Error("PDF intake is not permitted for this session.");
    error.name = "PdfIntakeAccessError";
    vi.mocked(previewPdfIntake).mockRejectedValueOnce(error);
    const { result } = renderHook(() => usePdfIntakePreview());
    act(() => result.current.selectPdf(pdf()));
    await act(async () => result.current.requestPreview());
    expect(result.current.selectedPdfFile).toBeNull();
    expect(result.current.pdfIntakePreview).toBeNull();
    expect(result.current.pdfIntakeError).toBe(error.message);
    await act(async () => result.current.requestPreview());
    expect(previewPdfIntake).toHaveBeenCalledTimes(1);
  });

});
