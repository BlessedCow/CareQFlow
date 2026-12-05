import { ArrowLeft } from "lucide-react";
import type { AuthorizationOrigin } from "../../hooks/useAuthorizationNavigation";
import { Button } from "../ui/Button";

const returnLabels: Record<AuthorizationOrigin, string> = {
  dashboard: "Back to Dashboard",
  authorizations: "Back to List",
  "voided-authorizations": "Back to Voided List",
  calendar: "Back to Calendar",
};

interface AuthorizationReturnActionsProps {
  origin: AuthorizationOrigin;
  onBack: () => void;
  onOpenAuthorizationList: () => void;
}

export function AuthorizationReturnActions({
  origin,
  onBack,
  onOpenAuthorizationList,
}: AuthorizationReturnActionsProps) {
  return (
    <nav
      aria-label="Authorization record navigation"
      className="flex flex-wrap items-center gap-2"
    >
      <Button onClick={onBack}>
        <ArrowLeft aria-hidden="true" className="h-4 w-4" />
        {returnLabels[origin]}
      </Button>
      {(origin === "dashboard" || origin === "calendar") && (
        <button
          type="button"
          onClick={onOpenAuthorizationList}
          className="cqf-action cqf-tone-accent min-h-[var(--cqf-control-height)] px-2 text-[13px] font-medium"
        >
          Authorization List
        </button>
      )}
    </nav>
  );
}
