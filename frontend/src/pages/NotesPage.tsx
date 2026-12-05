import { useCallback, useRef, useState } from "react";
import type { CurrentUser } from "../api/security";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Notice";
import { MyNotes, type NoteDraftState } from "./notes/MyNotes";
import { UserNotes } from "./notes/UserNotes";

export function NotesPage({ user, initialNoteId, onDraftStateChange }: {
  user: CurrentUser; initialNoteId: number | null; onDraftStateChange: (state: NoteDraftState) => void;
}) {
  const [mode, setMode] = useState<"own" | "inspect">("own");
  const state = useRef<NoteDraftState>({ dirty: false, busy: false });
  const [busy, setBusy] = useState(false);
  const switchMode = (next: "own" | "inspect") => {
    if (next === mode || state.current.busy || (next !== "own" && user.role !== "Admin")) return;
    if (state.current.dirty && !window.confirm("Discard unsaved note changes?")) return;
    setMode(next);
  };
  const updateState = useCallback((next: NoteDraftState) => {
    state.current = next;
    setBusy(next.busy);
    onDraftStateChange(next);
  }, [onDraftStateChange]);
  return <div className="space-y-3">
    <Notice>Notes are organizational work records. Authorized administrators can inspect and delete notes; only the owner can edit their contents. Save changes before leaving this workspace.</Notice>
    {user.role === "Admin" && <div role="group" aria-label="Notes workspace" className="flex flex-wrap gap-2">
      <Button variant={mode === "own" ? "primary" : "secondary"} aria-pressed={mode === "own"} disabled={busy} onClick={() => switchMode("own")}>My Notes</Button>
      <Button data-walkthrough="admin-user-notes" variant={mode === "inspect" ? "primary" : "secondary"} aria-pressed={mode === "inspect"} disabled={busy} onClick={() => switchMode("inspect")}>User Notes</Button>
    </div>}
    {mode === "inspect" && user.role === "Admin" ? <UserNotes onDraftStateChange={updateState} /> : <MyNotes initialNoteId={initialNoteId} onDraftStateChange={updateState} />}
  </div>;
}
