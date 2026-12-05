import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { deleteInspectedNote, fetchNoteOwners, inspectUserNotes, type PersonalNote } from "../../api/notes";
import { useNotesResource } from "../../hooks/useNotesResource";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { SectionPanel } from "../../components/ui/SectionPanel";
import { SelectField } from "../../components/ui/SelectField";
import { formatUsDate } from "../../utils/dateRanges";
import { NotesList } from "./NotesList";
import type { NoteDraftState } from "./MyNotes";

function InspectedNotes({ ownerId, onDraftStateChange }: { ownerId: number; onDraftStateChange: (state: NoteDraftState) => void }) {
  const load = useCallback((signal: AbortSignal) => inspectUserNotes(ownerId, signal), [ownerId]);
  const resource = useNotesResource(load);
  const [selected, setSelected] = useState<PersonalNote | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [mustReload, setMustReload] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(false);
  useLayoutEffect(() => () => {
    mutation.current?.abort();
    mutation.current = null;
    onDraftStateChange({ dirty: false, busy: false });
  }, [onDraftStateChange]);
  const remove = async () => {
    if (!selected || mutation.current || mustReload || !window.confirm("Permanently delete this user's note? This administrative action is audited.")) return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true); setError(null); setDeleted(false);
    onDraftStateChange({ dirty: false, busy: true });
    try {
      await deleteInspectedNote(ownerId, selected, controller.signal);
      if (controller.signal.aborted || mutation.current !== controller) return;
      resource.setValue((current) => current ? { ...current, notes: current.notes.filter((note) => note.id !== selected.id) } : null);
      setSelected(null); setDeleted(true);
    } catch {
      if (controller.signal.aborted || mutation.current !== controller) return;
      setSelected(null); resource.setValue(null); setMustReload(true);
      setError("Deletion could not be confirmed. Reload user notes before retrying.");
    } finally {
      if (mutation.current === controller) {
        mutation.current = null; setBusy(false);
        onDraftStateChange({ dirty: false, busy: false });
      }
    }
  };
  return <div className="space-y-3">
    {error && <Notice tone="danger">{error}</Notice>}
    {deleted && <Notice tone="success">User note deleted.</Notice>}
    <Button disabled={resource.loading || busy} onClick={() => { setSelected(null); setError(null); setDeleted(false); setMustReload(false); resource.reload(); }}>Reload user notes</Button>
    {resource.loading && <Notice>Loading inspected notes...</Notice>}
    {resource.error && <Notice tone="danger">{resource.error}</Notice>}
    {resource.value && <div className="grid gap-3 lg:grid-cols-[minmax(14rem,19rem)_minmax(0,1fr)]">
      <SectionPanel title="User notes"><NotesList notes={resource.value.notes} selectedId={selected?.id ?? null} disabled={busy || mustReload} onSelect={setSelected} /></SectionPanel>
      <SectionPanel title="Read-only note details">
        {selected ? <div className="space-y-2">
          <h3 className="[overflow-wrap:anywhere] font-semibold">{selected.title}</h3>
          <p className="text-xs text-[color:var(--cqf-text-secondary)]">{[selected.pinned ? "Pinned" : "", selected.reminder_date && !selected.completed ? `Reminder ${formatUsDate(selected.reminder_date)}` : ""].filter(Boolean).join(" · ")}</p>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere] rounded border border-[var(--cqf-border)] p-3 text-sm">{selected.body || "No note content."}</p>
          <Button variant="danger" disabled={busy || mustReload} onClick={() => void remove()}>Delete user note</Button>
          <p className="text-xs text-[color:var(--cqf-text-secondary)]">Last modified {new Date(selected.updated_at).toLocaleString()}</p>
        </div> : <p className="text-sm">Select a note to inspect it.</p>}
      </SectionPanel>
    </div>}
  </div>;
}

export function UserNotes({ onDraftStateChange }: { onDraftStateChange: (state: NoteDraftState) => void }) {
  const owners = useNotesResource(fetchNoteOwners);
  const [ownerId, setOwnerId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const updateState = useCallback((state: NoteDraftState) => { setBusy(state.busy); onDraftStateChange(state); }, [onDraftStateChange]);
  return <div className="space-y-3">
    <Notice>Administrative inspection and deletion are audited. Only the owner can edit note contents. Access notes only for authorized organizational purposes.</Notice>
    <SectionPanel title="Inspect user notes">
      {owners.loading && <Notice>Loading accounts...</Notice>}
      {owners.error && <Notice tone="danger">{owners.error}</Notice>}
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 max-w-xl"><SelectField label="User account" value={ownerId ?? ""} disabled={!owners.value || busy} onChange={(event) => setOwnerId(event.target.value ? Number(event.target.value) : null)}>
          <option value="">Select an account</option>
          {owners.value?.map((owner) => <option key={owner.id} value={owner.id}>{owner.username} ({owner.role}{owner.is_active ? "" : ", disabled"})</option>)}
        </SelectField></div>
        <Button disabled={owners.loading || busy} onClick={() => { setOwnerId(null); owners.reload(); }}>Reload accounts</Button>
      </div>
    </SectionPanel>
    {ownerId !== null && owners.value?.some((owner) => owner.id === ownerId) && <InspectedNotes key={ownerId} ownerId={ownerId} onDraftStateChange={updateState} />}
  </div>;
}
