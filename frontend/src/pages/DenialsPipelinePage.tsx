import { useMemo, useState } from "react";
import type { AuthRequest } from "../types/auth";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Notice";
import { FollowUpDashboard } from "./denialsPipeline/FollowUpDashboard";
import { FollowUpFormSections } from "./denialsPipeline/FollowUpFormSections";
import { getFollowUpItems, type FollowUpType } from "./denialsPipeline/followUpModels";
import type { SaveFollowUp } from "./denialsPipeline/useFollowUpForms";

interface DenialsPipelinePageProps {
  data: AuthRequest[];
  darkMode: boolean;
  selectedAuthId: string | null;
  canManageAuthorizations: boolean;
  onSelectAuth: (auth: AuthRequest) => void;
  onClearSelectedAuth: () => void;
  saveFollowUp: SaveFollowUp;
  onDraftStateChange?: (dirty: boolean) => void;
}

export function DenialsPipelinePage({ data, darkMode, selectedAuthId, canManageAuthorizations, onSelectAuth, onClearSelectedAuth, saveFollowUp, onDraftStateChange }: DenialsPipelinePageProps) {
  const [selection, setSelection] = useState<{ id: string; type: FollowUpType } | null>(null);
  const selectedAuth = data.find((auth) => auth.id === selectedAuthId && !auth.isVoided) ?? null;
  const followUpItems = useMemo(() => getFollowUpItems(data), [data]);
  const initialType = selectedAuth && selection?.id === selectedAuth.id ? selection.type : selectedAuth?.authType?.toLowerCase() === "retro" ? "Retro Auth" : followUpItems.find((item) => item.auth.id === selectedAuthId)?.type ?? "Denial";
  const back = () => { setSelection(null); onClearSelectedAuth(); };
  return (
    <div className="space-y-3" data-walkthrough="denials-workspace-header">
      <header><h2 className="text-xl font-semibold">Denials / P2P / Retro</h2><p className="mt-1 text-sm text-[color:var(--cqf-text-secondary)]">Review active follow-ups, prioritize deadlines, and open denial, peer review, appeal or retro authorization details. Recorded decision history remains separate.</p></header>
      <FollowUpDashboard data={data} darkMode={darkMode} selectedAuth={selectedAuth} followUpItems={followUpItems} onSelectAuth={(auth, type) => { setSelection({ id: auth.id, type }); onSelectAuth(auth); }} />
      {selectedAuthId && !selectedAuth && <div className="space-y-2"><Notice tone="warning">The selected authorization is no longer available.</Notice><Button onClick={back}>Clear selection</Button></div>}
      {selectedAuth && <FollowUpFormSections key={selectedAuth.id} selectedAuth={selectedAuth} initialType={initialType} darkMode={darkMode} canManageAuthorizations={canManageAuthorizations} saveFollowUp={saveFollowUp} onClearSelectedAuth={back} onDraftStateChange={onDraftStateChange} />}
    </div>
  );
}
