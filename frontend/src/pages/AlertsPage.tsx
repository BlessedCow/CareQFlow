import { BellRing } from "lucide-react";
import type { CurrentUser } from "../api/security";
import { Notice } from "../components/ui/Notice";
import type { NoteDraftState } from "./notes/MyNotes";
import { SystemNotes } from "./notes/SystemNotes";

interface AlertsPageProps {
  user: CurrentUser;
  hasSystemAlerts?: boolean;
  registeredInsurances: readonly string[];
  onDraftStateChange: (state: NoteDraftState) => void;
  onAlertsChanged?: () => void;
  onRegisteredOptionsChanged?: () => void;
}

export function AlertsPage({
  user,
  hasSystemAlerts = false,
  registeredInsurances,
  onDraftStateChange,
  onAlertsChanged,
  onRegisteredOptionsChanged,
}: AlertsPageProps) {
  if (user.role !== "Admin") return null;

  return (
    <div className="space-y-3" data-walkthrough="system-alerts">
      {hasSystemAlerts && (
        <Notice tone="warning">
          <span className="inline-flex items-center gap-2">
            <BellRing aria-hidden="true" className="h-4 w-4" />
            Pending system alerts
          </span>
        </Notice>
      )}
      <SystemNotes
        registeredInsurances={registeredInsurances}
        onDraftStateChange={onDraftStateChange}
        onAlertsChanged={onAlertsChanged}
        onRegisteredOptionsChanged={onRegisteredOptionsChanged}
      />
    </div>
  );
}
