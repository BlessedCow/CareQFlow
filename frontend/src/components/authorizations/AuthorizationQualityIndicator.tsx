import { CircleAlert } from "lucide-react";
import type { AuthorizationQualityAlert } from "../../types/auth";

export function AuthorizationQualityDetails({ alerts }: { alerts: AuthorizationQualityAlert[] }) {
  return (
    <ul className="space-y-2 text-xs">
      {alerts.map((alert) => (
        <li key={alert.assessment_id ?? "authorization"} className="break-words">
          <p className="font-medium">
            {alert.assessment_id === null
              ? "Authorization"
              : `${alert.instrument ?? "Assessment"} · ${alert.assessed_at ?? "Date unknown"} (#${alert.assessment_id})`}
          </p>
          {!!alert.days_before_admission && <p>{alert.days_before_admission.toLocaleString()} days before admission</p>}
          <ul className="list-disc pl-4">
            {alert.issues.map((issue) => <li key={issue}>{issue}</li>)}
          </ul>
        </li>
      ))}
    </ul>
  );
}

export function AuthorizationQualityIndicator({ alerts }: { alerts?: AuthorizationQualityAlert[] }) {
  if (!alerts?.length) return null;
  const count = alerts.reduce((total, alert) => total + alert.issues.length, 0);
  return (
    <details className="min-w-0" onClick={(event) => event.stopPropagation()}>
      <summary
        aria-label={`${count} data quality ${count === 1 ? "issue" : "issues"}`}
        className="flex cursor-pointer list-none items-center gap-1 text-[color:var(--cqf-danger)] focus-visible:outline-2"
      >
        <CircleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="sr-only">Data quality alerts</span>
      </summary>
      <div className="mt-1 rounded border border-[var(--cqf-border-strong)] p-2">
        <AuthorizationQualityDetails alerts={alerts} />
      </div>
    </details>
  );
}
