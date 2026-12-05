import { useEffect, useRef, useState } from "react";
import type { UpdateAuthRequestPayload } from "../../api/authStatus";
import type { AuthRequest } from "../../types/auth";
import {
  buildClearFollowUpPayload,
  buildFollowUpPayload,
  confirmClear,
  FOLLOW_UP_TYPES,
  getFollowUpDrafts,
  validateFollowUp,
  type FollowUpDrafts,
  type FollowUpType,
} from "./followUpModels";

export type SaveFollowUp = (id: string, payload: UpdateAuthRequestPayload) => Promise<AuthRequest>;

// The editor is keyed by authorization ID, so drafts never transfer to another record.
export function useFollowUpForms({ selectedAuth, canManageAuthorizations, saveFollowUp }: {
  selectedAuth: AuthRequest;
  canManageAuthorizations: boolean;
  saveFollowUp: SaveFollowUp;
}) {
  const [drafts, setDrafts] = useState(() => getFollowUpDrafts(selectedAuth));
  const [baseline, setBaseline] = useState(() => getFollowUpDrafts(selectedAuth));
  const [saving, setSaving] = useState<FollowUpType | null>(null);
  const [feedback, setFeedback] = useState<{ type: FollowUpType; error: boolean; message: string } | null>(null);
  const busy = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const dirty = (type: FollowUpType) => JSON.stringify(drafts[type]) !== JSON.stringify(baseline[type]);
  const hasChanges = FOLLOW_UP_TYPES.some(dirty);
  const writable = canManageAuthorizations && !selectedAuth.isVoided;

  function change<K extends FollowUpType>(type: K, field: keyof FollowUpDrafts[K], value: string | boolean) {
    if (!writable || busy.current) return;
    setDrafts((current) => ({ ...current, [type]: { ...current[type], [field]: value } }));
    setFeedback(null);
  }

  function discard(type: FollowUpType) {
    if (busy.current) return;
    setDrafts((current) => ({ ...current, [type]: baseline[type] }));
    setFeedback(null);
  }

  async function mutate(type: FollowUpType, clear = false) {
    if (!writable || busy.current) return;
    if (clear) {
      if (!confirmClear(type)) return;
    } else {
      if (!dirty(type)) return;
      const error = validateFollowUp(type, drafts);
      if (error) {
        setFeedback({ type, error: true, message: error });
        return;
      }
    }
    busy.current = true;
    setSaving(type);
    setFeedback(null);
    try {
      const payload = clear ? buildClearFollowUpPayload(type, selectedAuth) : buildFollowUpPayload(type, drafts, selectedAuth);
      const updated = await saveFollowUp(selectedAuth.id, payload);
      if (updated.id !== selectedAuth.id) throw new Error("Unexpected authorization response.");
      if (!mounted.current) return;
      const next = getFollowUpDrafts(updated);
      // Keep unsaved drafts in the other sections, but adopt the server's saved values.
      setDrafts((current) => {
        const result = { ...next };
        for (const key of FOLLOW_UP_TYPES) {
          if (key !== type && JSON.stringify(current[key]) !== JSON.stringify(baseline[key])) {
            Object.assign(result, { [key]: current[key] });
          }
        }
        return result;
      });
      setBaseline(next);
      setFeedback({ type, error: false, message: clear ? "Tracking details cleared." : "Follow-up details saved." });
    } catch {
      if (mounted.current) setFeedback({ type, error: true, message: "Unable to confirm the update. Your draft is retained. Reload CareQFlow and verify the saved details before retrying." });
    } finally {
      busy.current = false;
      if (mounted.current) setSaving(null);
    }
  }

  return { drafts, saving, feedback, dirty, hasChanges, writable, change, discard, mutate };
}
