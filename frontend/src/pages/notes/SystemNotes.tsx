import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { dismissRegisteredNameReview, fetchRegisteredNameReviews, registerReviewedName,
  type RegisteredNameReview } from "../../api/notes";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { SectionPanel } from "../../components/ui/SectionPanel";
import { useNotesResource } from "../../hooks/useNotesResource";
import type { NoteDraftState } from "./MyNotes";
import { findInsuranceNameVariants } from "../../utils/registeredNames";

function RegisterNameDialog({ note, variants, onConfirm, onCancel }: {
  note: RegisteredNameReview;
  variants: readonly string[];
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const cancelButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const previous = document.activeElement;
    if (typeof element.showModal === "function") element.showModal();
    else element.setAttribute("open", "");
    cancelButton.current?.focus();
    return () => {
      if (typeof element.close === "function") element.close();
      else element.removeAttribute("open");
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return <dialog ref={dialog} aria-labelledby={titleId} aria-modal="true"
    onCancel={(event) => { event.preventDefault(); onCancel(); }}
    className="m-auto w-full max-w-[min(30rem,calc(100%_-_2rem))] rounded-[var(--cqf-radius-md)] border border-[var(--cqf-border-strong)] bg-[var(--cqf-surface)] p-4 text-[color:var(--cqf-text)] shadow-xl backdrop:bg-black/50">
    <div className="space-y-3">
      <h2 id={titleId} className="font-semibold">Confirm registration</h2>
      <p className="text-sm [overflow-wrap:anywhere]">Are you sure you want to add “{note.name}” to registered {note.category === "facility" ? "facilities" : "insurance carriers"}?</p>
      {variants.length > 0 && <Notice tone="warning">
        Possible duplicate insurance: {variants.join("; ")}. Confirm that a separate registered option is needed.
      </Notice>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button ref={cancelButton} onClick={onCancel}>No</Button>
        <Button variant="primary" onClick={onConfirm}>Yes</Button>
      </div>
    </div>
  </dialog>;
}

export function SystemNotes({ registeredInsurances, onDraftStateChange, onAlertsChanged, onRegisteredOptionsChanged }: {
  registeredInsurances: readonly string[];
  onDraftStateChange: (state: NoteDraftState) => void;
  onAlertsChanged?: () => void;
  onRegisteredOptionsChanged?: () => void;
}) {
  const [cursors, setCursors] = useState([0]);
  const cursor = cursors[cursors.length - 1];
  const load = useCallback((signal: AbortSignal) => fetchRegisteredNameReviews(cursor, signal), [cursor]);
  const resource = useNotesResource(load);
  const mutation = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mustReload, setMustReload] = useState(false);
  const [confirmation, setConfirmation] = useState<RegisteredNameReview | null>(null);

  useLayoutEffect(() => () => {
    mutation.current?.abort();
    mutation.current = null;
    onDraftStateChange({ dirty: false, busy: false });
  }, [onDraftStateChange]);

  const reload = () => {
    setError(null);
    setMustReload(false);
    setCursors([0]);
    resource.reload();
    onAlertsChanged?.();
  };

  const resolve = async (note: RegisteredNameReview, action: "register" | "dismiss") => {
    if (mutation.current || mustReload) return;
    if (action === "dismiss" && !window.confirm(
      "Dismiss this system alert? It may return if the unregistered name is submitted again."
    )) return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setError(null);
    onDraftStateChange({ dirty: false, busy: true });
    try {
      if (action === "register") await registerReviewedName(note, controller.signal);
      else await dismissRegisteredNameReview(note.id, controller.signal);
      if (controller.signal.aborted || mutation.current !== controller) return;
      if (action === "register") onRegisteredOptionsChanged?.();
      reload();
    } catch {
      if (controller.signal.aborted || mutation.current !== controller) return;
      setError("The action could not be confirmed. Reload system alerts before retrying.");
      onAlertsChanged?.();
      if (action === "register") onRegisteredOptionsChanged?.();
      setMustReload(true);
      resource.setValue(null);
    } finally {
      if (mutation.current === controller) {
        mutation.current = null;
        setBusy(false);
        onDraftStateChange({ dirty: false, busy: false });
      }
    }
  };

  return <SectionPanel title="System Alerts">
    <div className="space-y-3">
      <Notice>Review unregistered facilities and insurance carriers. Add valid names directly to Settings or dismiss incorrect entries. Alerts remain pending until resolved.</Notice>
      <Button disabled={busy || resource.loading} onClick={reload}>Reload system alerts</Button>
      {resource.loading && <Notice>Loading system alerts...</Notice>}
      {resource.error && <Notice tone="danger">{resource.error}</Notice>}
      {error && <Notice tone="danger">{error}</Notice>}
      {resource.value && <>
        {resource.value.notes.length === 0 && <p className="text-sm">{cursor === 0 ? "No pending system alerts." : "No more system alerts."}</p>}
        {resource.value.notes.map((note) => {
          const variants = note.category === "insurance" ? findInsuranceNameVariants(note.name, registeredInsurances) : [];
          return <article key={note.id} className="min-w-0 space-y-2 rounded border border-[var(--cqf-border)] p-3">
            <h3 className="font-semibold">Unregistered {note.category} requires review</h3>
            <p className="text-sm [overflow-wrap:anywhere]">{note.name} is not registered in Settings. Review the name and add it if appropriate.</p>
            <p className="text-xs text-[color:var(--cqf-text-secondary)]">System generated · {new Date(note.created_at).toLocaleString()}</p>
            {variants.length > 0 && <Notice tone="warning">
              Possible duplicate insurance: {variants.join("; ")}. Review existing registered options before adding another.
            </Notice>}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" disabled={busy || mustReload} onClick={() => setConfirmation(note)}>
                {note.category === "facility" ? "Add Facility" : "Add Insurance"}
              </Button>
              <Button variant="danger-solid" disabled={busy || mustReload} onClick={() => void resolve(note, "dismiss")}>
                Dismiss Note
              </Button>
            </div>
          </article>;
        })}
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || cursors.length === 1} onClick={() => setCursors((current) => current.slice(0, -1))}>Previous</Button>
          <Button disabled={busy || !resource.value.has_more} onClick={() => {
            const notes = resource.value?.notes;
            const last = notes?.[notes.length - 1];
            if (last) setCursors((current) => [...current, last.id]);
          }}>Next</Button>
        </div>
      </>}
      {confirmation && <RegisterNameDialog note={confirmation}
        variants={confirmation.category === "insurance" ? findInsuranceNameVariants(confirmation.name, registeredInsurances) : []}
        onCancel={() => setConfirmation(null)}
        onConfirm={() => {
          const note = confirmation;
          setConfirmation(null);
          void resolve(note, "register");
        }} />}
    </div>
  </SectionPanel>;
}
