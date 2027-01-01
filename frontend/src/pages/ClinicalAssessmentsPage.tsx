import { useMemo, useState } from "react";
import { ClinicalAssessmentsSection } from "../components/authorizations/ClinicalAssessmentsSection";
import type { HistoryFilters } from "../components/authorizations/AssessmentTrends";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Notice";
import type { AuthRequest } from "../types/auth";
import { parseDateOnly } from "../utils/authSchedule";

interface Props {
  data: (Pick<AuthRequest, "id" | "facility" | "patientId" | "authNumber" | "admissionDate" | "isVoided">
    & Partial<Pick<AuthRequest, "dateOfBirth">>)[];
  loading: boolean;
  error: string | null;
}

const control = "mt-1 block w-full rounded-md border border-[var(--cqf-border)] bg-[var(--cqf-surface)] p-2";
type Sort = "admission-newest" | "admission-oldest" | "patient-asc" | "patient-desc";

export default function ClinicalAssessmentsPage({ data, loading, error }: Props) {
  const [query, setQuery] = useState("");
  const [facility, setFacility] = useState("");
  const [id, setId] = useState("");
  const [from, setFrom] = useState("");
  const [through, setThrough] = useState("");
  const [sort, setSort] = useState<Sort>("admission-newest");
  const [historyFilters, setHistoryFilters] = useState<HistoryFilters>({ instrument: "", from: "", through: "" });
  const invalidRange = Boolean(from && through && from > through);

  const active = useMemo(() => data.filter((row) => !row.isVoided), [data]);
  const facilities = useMemo(() => [...new Set(active.map((row) => row.facility).filter(Boolean))].sort(), [active]);
  const matches = useMemo(() => {
    if (invalidRange) return [];
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return active.filter((row) => {
      const values = `${row.patientId} ${row.facility} ${row.authNumber} #${row.id}`.toLowerCase();
      if (facility && row.facility !== facility) return false;
      if (!terms.every((term) => values.includes(term))) return false;
      const day = row.admissionDate ?? "";
      if ((from || through) && (!parseDateOnly(day) || (from && day < from) || (through && day > through))) return false;
      return true;
    }).sort((a, b) => {
      const name = a.patientId.localeCompare(b.patientId);
      if (sort === "patient-asc") return name || a.id.localeCompare(b.id);
      if (sort === "patient-desc") return -name || a.id.localeCompare(b.id);
      const aDate = a.admissionDate && parseDateOnly(a.admissionDate) ? a.admissionDate : "";
      const bDate = b.admissionDate && parseDateOnly(b.admissionDate) ? b.admissionDate : "";
      if (!aDate || !bDate) return Number(!aDate) - Number(!bDate) || name || a.id.localeCompare(b.id);
      const order = aDate.localeCompare(bDate);
      return (sort === "admission-oldest" ? order : -order) || name || a.id.localeCompare(b.id);
    });
  }, [active, facility, from, through, query, sort, invalidRange]);
  const selected = matches.find((row) => row.id === id);

  if (error) return <Notice tone="danger">Unable to load authorization records.</Notice>;
  if (loading) return <Notice>Loading authorizations...</Notice>;

  function reset() {
    setQuery("");
    setFacility("");
    setFrom("");
    setThrough("");
    setSort("admission-newest");
  }

  return (
    <div className="min-w-0 space-y-4 rounded-xl border border-[var(--cqf-border)] bg-[var(--cqf-surface)] p-4">
      <fieldset className="space-y-3 text-sm">
        <legend className="font-semibold">Find an authorization</legend>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label>Facility
            <select className={control} value={facility} onChange={(event) => setFacility(event.target.value)}>
              <option value="">All facilities</option>
              {facilities.map((name) => <option key={name}>{name}</option>)}
            </select>
          </label>
          <label>Admitted from
            <input type="date" className={control} value={from} onChange={(event) => setFrom(event.target.value)} />
          </label>
          <label>Admitted through
            <input type="date" className={control} value={through} onChange={(event) => setThrough(event.target.value)} />
          </label>
          <label>Sort authorizations
            <select className={control} value={sort} onChange={(event) => setSort(event.target.value as Sort)}>
              <option value="admission-newest">Newest admission</option>
              <option value="admission-oldest">Oldest admission</option>
              <option value="patient-asc">Patient name A–Z</option>
              <option value="patient-desc">Patient name Z–A</option>
            </select>
          </label>
        </div>
        {invalidRange && <Notice tone="warning">Admission start date must not follow the end date.</Notice>}
        <div className="rounded-md border border-[var(--cqf-border-strong)] p-3 space-y-2">
          <label className="block">Search authorizations
            <input type="search" autoComplete="off" className={control} value={query}
              placeholder="Patient name, facility, or authorization reference"
              onChange={(event) => setQuery(event.target.value)} />
          </label>
          <div className="max-h-80 overflow-auto rounded border border-[var(--cqf-border)]">
            <table aria-label="Authorizations" className="w-full border-collapse text-left text-sm">
              <thead className="sticky top-0 bg-[var(--cqf-surface)]">
                <tr>{["Client", "Facility", "Authorization", "Admission", ""].map((header, index) =>
                  <th key={index} scope="col" className="p-2">{header || "Action"}</th>)}</tr>
              </thead>
              <tbody>{matches.map(row => <tr key={row.id} className="border-t border-[var(--cqf-border)]">
                <td className="p-2">{row.patientId}</td><td className="p-2">{row.facility}</td>
                <td className="p-2">{row.authNumber} (#{row.id})</td>
                <td className="p-2">{row.admissionDate || "Unknown"}</td>
                <td className="p-2"><Button variant={selected?.id === row.id ? "primary" : "secondary"}
                  aria-label={`View assessments for authorization #${row.id}`} aria-pressed={selected?.id === row.id}
                  onClick={() => setId(row.id)}>View assessments</Button></td>
              </tr>)}</tbody>
            </table>
          </div>
        </div>
        <Button onClick={reset}>Reset authorization filters</Button>
      </fieldset>
      {selected ? (
        <ClinicalAssessmentsSection key={selected.id} authId={selected.id} admissionDate={selected.admissionDate}
          dateOfBirth={selected.dateOfBirth} showTrends historyFilters={historyFilters}
          onHistoryFiltersChange={setHistoryFilters} />
      ) : (
        <Notice>{matches.length
          ? "Select one authorization to review scores. Manage assessments from the authorization record."
          : "No active authorizations match this search."}</Notice>
      )}
    </div>
  );
}
