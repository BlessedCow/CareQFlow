import type { AuthRequest } from "../../types/auth";
import { SectionPanel } from "../../components/ui/SectionPanel";
import { Button } from "../../components/ui/Button";
import { formatDateOnly, formatValue } from "../../components/authorizations/recordFormatting";

export function SelectedAuthorizationBanner({ selectedAuth, onBack, busy }: {
  selectedAuth: AuthRequest;
  onBack: () => void;
  busy: boolean;
}) {
  return (
    <SectionPanel title="Selected authorization">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0"><h3 className="break-words text-lg font-semibold">{selectedAuth.patientId}</h3><p className="mt-1 text-xs text-[color:var(--cqf-text-secondary)]">{selectedAuth.facility} · {selectedAuth.payer} · {selectedAuth.loc}</p></div>
        <Button disabled={busy} onClick={onBack}>Back to Dashboard</Button>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-[13px] lg:grid-cols-4">
        {[ ["Payer reference",formatValue(selectedAuth.authNumber)], ["Authorization type",formatValue(selectedAuth.authType)], ["Current status",selectedAuth.status], ["Requested / approved days",`${selectedAuth.requestedDays} / ${selectedAuth.approvedDays}`], ["Denied days", formatValue(selectedAuth.deniedDays)], ["Authorization start", formatDateOnly(selectedAuth.dateStr)], ["Last covered day", formatDateOnly(selectedAuth.authEndDate)] ].map(([label,value]) => <div key={label}><dt className="text-xs text-[color:var(--cqf-text-secondary)]">{label}</dt><dd className="mt-1 break-words font-medium">{value}</dd></div>)}
      </dl>
    </SectionPanel>
  );
}
