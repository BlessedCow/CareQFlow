import { useMemo, useState } from "react";
import type { AuthRequest } from "../types/auth";
import { DataTable } from "../components/DataTable";
import { Button } from "../components/ui/Button";
import { SectionPanel } from "../components/ui/SectionPanel";

interface Props {
  records: AuthRequest[];
  darkMode: boolean;
  isAdmin: boolean;
  onRestore: (auth: AuthRequest) => void;
  onDelete: (auth: AuthRequest) => void;
  onView: (auth: AuthRequest) => void;
}

export function VoidedAuthorizationsPage({
  records,
  darkMode,
  isAdmin,
  onRestore,
  onDelete,
  onView,
}: Props) {
  const [query, setQuery] = useState("");
  const [facility, setFacility] = useState("");
  const [loc, setLoc] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [dateField, setDateField] = useState<"voidedAt" | "dateStr">(
    "voidedAt"
  );

  const voided = useMemo(
    () => records.filter((record) => record.isVoided),
    [records]
  );
  const facilities = useMemo(
    () => [...new Set(voided.map((r) => r.facility))].sort(),
    [voided]
  );
  const locs = useMemo(
    () => [...new Set(voided.map((r) => r.loc))].sort(),
    [voided]
  );
  const matching = useMemo(
    () =>
      voided.filter((record) => {
        const search = [
          record.patientId,
          record.memberId,
          record.authNumber,
          record.facility,
          record.loc,
          record.payer,
          record.voidReason ?? "",
        ]
          .join(" ")
          .toLocaleLowerCase();
        const date =
          dateField === "voidedAt"
            ? record.voidedAt?.slice(0, 10)
            : record.dateStr;
        return (
          search.includes(query.trim().toLocaleLowerCase()) &&
          (!facility || record.facility === facility) &&
          (!loc || record.loc === loc) &&
          (!from || (date != null && date >= from)) &&
          (!to || (date != null && date <= to))
        );
      }),
    [voided, query, facility, loc, from, to, dateField]
  );

  const fieldClass =
    "min-h-[var(--cqf-control-height)] w-full min-w-0 rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border-strong)] bg-[var(--cqf-surface)] px-2 py-1 text-[13px] text-[color:var(--cqf-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--cqf-focus)]";
  return (
    <SectionPanel
      title="Archived authorization records"
      description="Archived clinical history remains available. Only Admins can restore or permanently delete records."
    >
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-[color:var(--cqf-text-secondary)]">
            Search name, identifiers, payer or reason
            <input
              aria-label="Search voided authorizations"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className={fieldClass}
              placeholder="Search records"
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-[color:var(--cqf-text-secondary)]">
            Facility
            <select
              value={facility}
              onChange={(e) => setFacility(e.target.value)}
              className={fieldClass}
            >
              <option value="">All facilities</option>
              {facilities.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-[color:var(--cqf-text-secondary)]">
            Level of care
            <select
              value={loc}
              onChange={(e) => setLoc(e.target.value)}
              className={fieldClass}
            >
              <option value="">All LOCs</option>
              {locs.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-[color:var(--cqf-text-secondary)]">
            Date basis
            <select
              value={dateField}
              onChange={(e) =>
                setDateField(e.target.value as "voidedAt" | "dateStr")
              }
              className={fieldClass}
            >
              <option value="voidedAt">Date voided</option>
              <option value="dateStr">Authorization start date</option>
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-[color:var(--cqf-text-secondary)]">
            From
            <input
              type="date"
              value={from}
              max={to || undefined}
              onChange={(e) => setFrom(e.target.value)}
              className={fieldClass}
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-[color:var(--cqf-text-secondary)]">
            To
            <input
              type="date"
              value={to}
              min={from || undefined}
              onChange={(e) => setTo(e.target.value)}
              className={fieldClass}
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--cqf-border)] pb-3 text-[13px] text-[color:var(--cqf-text-secondary)]">
          <span>
            {matching.length} of {voided.length} voided records
          </span>
          <Button
            onClick={() => {
              setQuery("");
              setFacility("");
              setLoc("");
              setFrom("");
              setTo("");
              setDateField("voidedAt");
            }}
          >
            Clear filters
          </Button>
        </div>
        <DataTable
          data={matching}
          darkMode={darkMode}
          onView={onView}
          onRestore={isAdmin ? onRestore : undefined}
          onDelete={isAdmin ? onDelete : undefined}
        />
      </div>
    </SectionPanel>
  );
}
