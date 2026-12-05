import { useCallback, useId, useLayoutEffect, useRef } from "react";
import { fetchOwnNote } from "../../api/notes";
import { useNotesResource } from "../../hooks/useNotesResource";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { formatUsDate } from "../../utils/dateRanges";

export function NoteReminderDialog({ noteId, onClose }: { noteId: number; onClose: () => void }) {
  const load = useCallback((signal: AbortSignal) => fetchOwnNote(noteId, signal), [noteId]);
  const resource = useNotesResource(load);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement;
    if (!element) return;
    if (typeof element.showModal === "function") element.showModal();
    else element.setAttribute("open", "");
    return () => {
      if (typeof element.close === "function") element.close();
      else element.removeAttribute("open");
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return <dialog ref={dialog} aria-labelledby={titleId} aria-modal="true" onCancel={(event) => { event.preventDefault(); onClose(); }}
    className="m-auto max-h-[85vh] w-full max-w-[min(44rem,calc(100%_-_2rem))] overflow-auto rounded-[var(--cqf-radius-md)] border border-[var(--cqf-border-strong)] bg-[var(--cqf-surface)] p-4 text-[color:var(--cqf-text)] shadow-xl backdrop:bg-black/50">
    <div className="mb-3 flex items-start justify-between gap-3">
      <h2 id={titleId} className="font-semibold">Note reminder</h2>
      <Button onClick={onClose}>Close</Button>
    </div>
    {resource.loading && <Notice>Loading note...</Notice>}
    {resource.error && <div className="space-y-2"><Notice tone="danger">{resource.error}</Notice><Button onClick={resource.reload}>Retry</Button></div>}
    {resource.value && <div className="space-y-3">
      <h3 className="font-semibold [overflow-wrap:anywhere]">{resource.value.title}</h3>
      {resource.value.reminder_date && <p className="text-xs text-[color:var(--cqf-text-secondary)]">Reminder {formatUsDate(resource.value.reminder_date)}</p>}
      <div className="whitespace-pre-wrap [overflow-wrap:anywhere] rounded border border-[var(--cqf-border)] p-3 text-sm">{resource.value.body || "No note content."}</div>
    </div>}
  </dialog>;
}
