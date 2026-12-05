import { useLayoutEffect, useRef, useState, type SubmitEvent } from "react";
import { deletePersonalNote, fetchOwnNotes, NotesAccessError, savePersonalNote, type NoteContent, type PersonalNote } from "../../api/notes";
import { useNotesResource } from "../../hooks/useNotesResource";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { SectionPanel } from "../../components/ui/SectionPanel";
import { emptyNote, noteContent, validateNote } from "./noteModels";
import { NotesList, noteControlClass } from "./NotesList";

export interface NoteDraftState { dirty: boolean; busy: boolean }

export function MyNotes({ initialNoteId, onDraftStateChange }: {
  initialNoteId: number | null; onDraftStateChange: (state: NoteDraftState) => void;
}) {
  const resource = useNotesResource(fetchOwnNotes);
  const [selected, setSelected] = useState<PersonalNote | null>(null);
  const [draft, setDraft] = useState<NoteContent | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [mustReload, setMustReload] = useState(false);
  const mutation = useRef<AbortController | null>(null);
  const openedInitial = useRef(false);
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(selected ? noteContent(selected) : emptyNote());
  useLayoutEffect(() => { onDraftStateChange({ dirty, busy }); }, [dirty, busy, onDraftStateChange]);
  useLayoutEffect(() => () => {
    mutation.current?.abort();
    mutation.current = null;
    onDraftStateChange({ dirty: false, busy: false });
  }, [onDraftStateChange]);

  useLayoutEffect(() => {
    if (!resource.value || openedInitial.current) return;
    openedInitial.current = true;
    if (initialNoteId === null) return;
    const note = resource.value.notes.find((item) => item.id === initialNoteId);
    if (note) { setSelected(note); setDraft(noteContent(note)); }
    else setError("The requested reminder note is no longer available.");
  }, [resource.value, initialNoteId]);

  useLayoutEffect(() => {
    if (!dirty && !busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);

  const canDiscard = () => !mutation.current && (!dirty || window.confirm("Discard unsaved note changes?"));
  const select = (note: PersonalNote | null, newNote = false) => {
    if (!canDiscard() || mustReload) return;
    setSelected(note); setDraft(note ? noteContent(note) : newNote ? emptyNote() : null);
    setError(null); setNotice(null);
  };
  const reload = () => {
    if (!canDiscard()) return;
    setSelected(null); setDraft(null); setError(null); setNotice(null); setMustReload(false);
    resource.reload();
  };
  const change = <K extends keyof NoteContent>(key: K, value: NoteContent[K]) => {
    if (mutation.current || mustReload) return;
    setDraft((current) => current ? { ...current, [key]: value } : current);
    setError(null); setNotice(null);
  };
  const perform = async (operation: (signal: AbortSignal) => Promise<PersonalNote | null>) => {
    if (mutation.current || mustReload || !resource.value) return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true); setError(null); setNotice(null);
    onDraftStateChange({ dirty, busy: true });
    try {
      const saved = await operation(controller.signal);
      if (mutation.current !== controller || controller.signal.aborted) return;
      resource.setValue((current) => current ? { ...current, notes: saved
        ? [...current.notes.filter((note) => note.id !== saved.id), saved]
        : current.notes.filter((note) => note.id !== selected?.id) } : null);
      setSelected(saved); setDraft(saved ? noteContent(saved) : null);
      setNotice(saved ? "Note saved." : "Note deleted.");
    } catch (failure) {
      if (mutation.current !== controller || controller.signal.aborted) return;
      if (failure instanceof NotesAccessError) {
        resource.setValue(null); setSelected(null); setDraft(null);
        setError(failure.message);
      } else {
        setError(`${failure instanceof Error ? failure.message : "Unable to save the note."} The result may be uncertain. Reload notes before retrying.`);
      }
      setMustReload(true);
    } finally {
      if (mutation.current === controller) { mutation.current = null; setBusy(false); }
    }
  };
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft || !dirty || mutation.current || mustReload || !resource.value) return;
    const validation = validateNote(draft);
    if (validation) { setError(validation); return; }
    if (!selected && resource.value.notes.length >= resource.value.limit) return;
    void perform((signal) => savePersonalNote({ ...draft, title: draft.title.trim() }, selected, signal));
  };
  const remove = () => {
    if (!selected || mutation.current || mustReload || !window.confirm("Permanently delete this note?")) return;
    void perform(async (signal) => { await deletePersonalNote(selected, signal); return null; });
  };
  const list = resource.value;
  return <div className="space-y-3" data-walkthrough="personal-notes" aria-busy={resource.loading}>
    {resource.loading && <Notice>Loading your notes...</Notice>}
    {resource.error && <Notice tone="danger">{resource.error}</Notice>}
    {error && <Notice tone="danger">{error}</Notice>}
    {notice && <Notice tone="success">{notice}</Notice>}
    <div className="grid gap-3 lg:grid-cols-[minmax(14rem,19rem)_minmax(0,1fr)]">
      <SectionPanel title="My Notes" description={list ? `${list.notes.length} of ${list.limit} notes used` : undefined}>
        <div className="mb-3 flex flex-wrap gap-2">
          <Button variant="primary" disabled={!list || list.notes.length >= list.limit || busy || mustReload} onClick={() => select(null, true)}>New note</Button>
          <Button disabled={busy || resource.loading} onClick={reload}>Reload notes</Button>
        </div>
        {list && <NotesList notes={list.notes} selectedId={selected?.id ?? null} disabled={busy || mustReload} onSelect={select} />}
      </SectionPanel>
      <SectionPanel title={draft ? selected ? "Edit note" : "New note" : "Note details"}>
        {draft ? <form aria-label="Note editor" className="space-y-3" onSubmit={submit} noValidate>
          <fieldset disabled={busy || mustReload} className="min-w-0 space-y-3">
            <label className="block space-y-1 text-xs font-medium">Title<input className={noteControlClass} value={draft.title} onChange={(event) => change("title", event.target.value)} required maxLength={160} /></label>
            <label className="block space-y-1 text-xs font-medium">Note content<textarea className={`${noteControlClass} min-h-64 resize-y`} rows={12} value={draft.body} onChange={(event) => change("body", event.target.value)} maxLength={16000} /></label>
            <div className="flex flex-wrap items-end gap-3">
              <label className="block space-y-1 text-xs font-medium">Reminder date<input type="date" className={noteControlClass} value={draft.reminder_date ?? ""} onChange={(event) => { change("reminder_date", event.target.value || null); change("completed", false); }} /></label>
              <Button aria-pressed={draft.pinned} variant={draft.pinned ? "primary" : "secondary"} onClick={() => change("pinned", !draft.pinned)}>{draft.pinned ? "Pinned" : "Pin note"}</Button>
            </div>
          </fieldset>
          <p className="text-xs text-[color:var(--cqf-text-secondary)]">Changes are stored only after saving. Remove the reminder date to stop reminders, or delete a note when it is no longer needed.</p>
          {draft.completed && <Notice tone="info">This previously completed note has no active reminder. Change the reminder date to reactivate it.</Notice>}
          {selected && <p className="text-xs text-[color:var(--cqf-text-secondary)]">Last saved {new Date(selected.updated_at).toLocaleString()}</p>}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--cqf-border)] pt-3">
            {selected && <Button variant="danger" className="mr-auto" disabled={busy || mustReload} onClick={remove}>Delete note</Button>}
            <Button disabled={busy || mustReload} onClick={() => select(null)}>Close note</Button>
            <Button variant="primary" type="submit" disabled={busy || mustReload || !dirty || !list}>{busy ? "Saving..." : "Save note"}</Button>
          </div>
        </form> : <p className="text-sm text-[color:var(--cqf-text-secondary)]">Choose an existing note or create a new one.</p>}
      </SectionPanel>
    </div>
  </div>;
}
