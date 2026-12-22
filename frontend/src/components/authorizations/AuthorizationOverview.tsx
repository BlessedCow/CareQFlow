import { useId } from "react";
import type { AuthRequest } from "../../types/auth";
import { authorizationIssues } from "./authorizationQuality";
import { DataQualityIssues } from "./DataQualityIssues";
import {
  formatDateOnly,
  formatDateTime,
  formatValue,
} from "./recordFormatting";

interface OverviewField {
  label: string;
  value: string;
  fullWidth?: boolean;
}

function OverviewGroup({
  title,
  fields,
}: {
  title: string;
  fields: OverviewField[];
}) {
  const headingId = useId();

  return (
    <section
      aria-labelledby={headingId}
      className="min-w-0 rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border)]"
    >
      <h4
        id={headingId}
        className="border-b border-[var(--cqf-border)] bg-[var(--cqf-surface-subtle)] px-3 py-2 text-[13px] font-semibold"
      >
        {title}
      </h4>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-3 p-3 sm:grid-cols-2">
        {fields.map(({ label, value, fullWidth }) => (
          <div
            key={label}
            className={fullWidth ? "min-w-0 sm:col-span-2" : "min-w-0"}
          >
            <dt className="text-xs font-medium text-[color:var(--cqf-text-secondary)]">
              {label}
            </dt>
            <dd className="mt-1 whitespace-pre-wrap break-words text-[13px] font-medium text-[color:var(--cqf-text)]">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function AuthorizationOverview({ auth }: { auth: AuthRequest }) {
  return (
    <section aria-label="Authorization information" className="space-y-3">
      <h3 className="text-sm font-semibold">Authorization information</h3>
      <DataQualityIssues issues={authorizationIssues(auth)} />
      <div className="grid items-start gap-3 xl:grid-cols-2">
        <OverviewGroup
          title="Member and coverage"
          fields={[
            { label: "Member ID", value: formatValue(auth.memberId) },
            { label: "Group Number", value: formatValue(auth.groupNumber) },
            { label: "Date of Birth", value: formatDateOnly(auth.dateOfBirth) },
            { label: "Insurance Plan", value: formatValue(auth.insurancePlan) },
          ]}
        />
        <OverviewGroup
          title="Treatment schedule"
          fields={[
            {
              label: "Admission Date",
              value: formatDateOnly(auth.admissionDate),
            },
            { label: "Auth Start Date", value: formatDateOnly(auth.dateStr) },
            {
              label: "Programming Days",
              value: formatValue(auth.programmingDays),
            },
          ]}
        />
        <OverviewGroup
          title="Submission and review"
          fields={[
            {
              label: "Submitted Date",
              value: formatDateTime(auth.submittedAt),
            },
            { label: "Decision Date", value: formatDateTime(auth.decisionAt) },
            { label: "UR Specialist", value: formatValue(auth.urSpecialist) },
            {
              label: "Submission Method",
              value: formatValue(auth.submissionMethods),
            },
          ]}
        />
        {auth.isVoided && (
          <OverviewGroup
            title="Archive information"
            fields={[
              {
                label: "Date Voided",
                value: formatDateTime(auth.voidedAt),
                fullWidth: true,
              },
              {
                label: "Void Reason",
                value: formatValue(auth.voidReason),
                fullWidth: true,
              },
            ]}
          />
        )}
      </div>
    </section>
  );
}
