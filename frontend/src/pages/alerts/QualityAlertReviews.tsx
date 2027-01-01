import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { reviewQualityAlerts, type QualityAlert, type QualityAlertChange, type ReviewReason } from "../../api/qualityAlerts";
import type { AuthRequest } from "../../types/auth";

const reasons: Record<ReviewReason, string> = {
  known_exception: "Known exception",
  reviewed_no_action: "Reviewed, no action needed",
  tracked_elsewhere: "Tracked elsewhere",
};

export function QualityAlertReviews({ authorizations, onOpenAuthorization, onRefreshQuality, qualityError, onAlertsChanged }: {
  authorizations: AuthRequest[];
  onOpenAuthorization?: (auth: AuthRequest, assessment: boolean) => void;
  onRefreshQuality?: () => void;
  qualityError?: string | null;
  onAlertsChanged?: () => void;
}) {
  const [items, setItems] = useState<QualityAlert[]>([]);
  const [tab, setTab] = useState<"Active" | "Acknowledged" | "Archived">("Active");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [dismiss, setDismiss] = useState<string | null>(null);
  const [reason, setReason] = useState<ReviewReason>("reviewed_no_action");
  const request = useRef<AbortController | null>(null);

  async function load(change?: QualityAlertChange) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(null);
    try {
      const rows = await reviewQualityAlerts(change, controller.signal);
      if (controller.signal.aborted) return;
      setItems(rows);
      setDismiss(null);
      if (change) onAlertsChanged?.();
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Unable to load alerts.");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  useEffect(() => {
    void load();
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, []);
  const visible = items.filter(row => tab === "Active" ? row.status === "active"
    : tab === "Acknowledged" ? row.status === "acknowledged"
    : ["dismissed", "resolved", "reopened"].includes(row.status));
  const batch = visible.slice(0, 1000).map(row => row.key);
  return <section aria-label="Authorization data quality" className="space-y-2 rounded-md border border-[var(--cqf-border)] p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">Authorization data quality</h2>
      <Button disabled={busy} onClick={() => { onRefreshQuality?.(); void load(); }}>Refresh data quality</Button>
    </div>
    <div role="group" aria-label="Alert status" className="flex gap-2 flex-wrap">
      {(["Active", "Acknowledged", "Archived"] as const).map(value =>
        <Button key={value} variant={tab === value ? "primary" : "secondary"} aria-pressed={tab === value}
          onClick={() => { setTab(value); setDismiss(null); }}>{value}</Button>)}
    </div>
    {tab !== "Archived" && batch.length > 0 && <div className="flex flex-wrap gap-2">
      {tab === "Active" && <Button disabled={busy || !!error} onClick={() => {
        if (window.confirm(`Acknowledge ${batch.length} alerts?`)) void load({ keys: batch, action: "acknowledge" });
      }}>{visible.length > batch.length ? "Acknowledge first 1,000" : "Acknowledge all"}</Button>}
      <Button disabled={busy || !!error} onClick={() => {
        setReason("reviewed_no_action"); setDismiss("bulk");
      }}>{visible.length > batch.length ? "Dismiss first 1,000" : "Dismiss all"}</Button>
      {dismiss === "bulk" && <div className="flex flex-wrap items-end gap-2">
        <label>Dismissal reason for {batch.length} alerts
          <select className="block rounded border border-[var(--cqf-border)] bg-[var(--cqf-surface)] p-2"
            value={reason} onChange={event => setReason(event.target.value as ReviewReason)}>
            {Object.entries(reasons).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <Button disabled={busy} onClick={() => setDismiss(null)}>Cancel</Button>
        <Button variant="primary" disabled={busy || !!error}
          onClick={() => void load({ keys: batch, action: "dismiss", reason })}>Confirm bulk dismissal</Button>
      </div>}
    </div>}
    {qualityError && <Notice tone="warning">{qualityError}</Notice>}
    {error && <Notice tone="danger">{error}</Notice>}
    {busy && <Notice>Loading data quality alerts...</Notice>}
    {!busy && !error && !visible.length && <Notice>No {tab.toLowerCase()} authorization data quality alerts.</Notice>}
    {visible.map(row => {
      const auth = authorizations.find(item => item.id === String(row.auth_id));
      return <div key={row.key} className="space-y-2 border-t border-[var(--cqf-border)] py-2">
        <div className="font-medium">{auth ? `${auth.patientId} · ${auth.facility}` : "Authorization"} (#{row.auth_id})</div>
        {row.assessment_id > 0 && <p className="text-xs">Assessment #{row.assessment_id}</p>}
        <p>{row.issue}</p>
        {row.reviewed_at && <p className="text-xs">{row.status} · {row.reviewed_at} · User #{row.reviewed_by}
          {row.reason ? ` · ${reasons[row.reason]}` : ""}</p>}
        <div className="flex flex-wrap gap-2">
          {auth && onOpenAuthorization && <Button onClick={() => onOpenAuthorization(auth, row.assessment_id > 0)}>
            {row.assessment_id ? "View assessments" : "View authorization"}</Button>}
          {row.status === "active" && <Button disabled={busy || !!error} onClick={() => void load({ key: row.key, action: "acknowledge" })}>Acknowledge</Button>}
          {["active", "acknowledged"].includes(row.status) && <Button disabled={busy || !!error} onClick={() => {
            setReason("reviewed_no_action"); setDismiss(row.key);
          }}>Dismiss</Button>}
          {["dismissed", "acknowledged"].includes(row.status) && <Button disabled={busy || !!error} onClick={() => void load({ key: row.key, action: "restore" })}>Restore</Button>}
        </div>
        {dismiss === row.key && <div className="flex flex-wrap items-end gap-2">
          <label>Dismissal reason
            <select className="block rounded border border-[var(--cqf-border)] bg-[var(--cqf-surface)] p-2"
              value={reason} onChange={event => setReason(event.target.value as ReviewReason)}>
              {Object.entries(reasons).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <Button disabled={busy} onClick={() => setDismiss(null)}>Cancel</Button>
          <Button variant="primary" disabled={busy || !!error} onClick={() => void load({ key: row.key, action: "dismiss", reason })}>Confirm dismissal</Button>
        </div>}
      </div>;
    })}
  </section>;
}
