import { formatProgrammingDays, getProgrammingDays, PROGRAMMING_WEEKDAYS } from "../../utils/authSchedule";
import { cn } from "../../utils/cn";

interface ProgrammingDaysControlProps {
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}

const fullNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function ProgrammingDaysControl({ value, disabled = false, onChange }: ProgrammingDaysControlProps) {
  const days = getProgrammingDays(value) ?? [];
  return (
    <fieldset className="min-w-0 space-y-1">
      <legend className="text-[13px] font-medium text-[color:var(--cqf-text-secondary)]">Programming Days</legend>
      <div className="flex flex-wrap gap-1">
        {PROGRAMMING_WEEKDAYS.map((label, index) => {
          const day = (index + 1) % 7;
          const selected = days.includes(day);
          return (
            <button key={day} type="button" aria-label={fullNames[index]} aria-pressed={selected}
              disabled={disabled || (selected && days.length === 1)}
              onClick={() => onChange(formatProgrammingDays(selected ? days.filter((item) => item !== day) : [...days, day]))}
              className={cn("min-h-[var(--cqf-control-height)] min-w-8 rounded-[var(--cqf-radius-sm)] border px-2 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-[color:var(--cqf-focus)] disabled:opacity-60", selected ? "border-[var(--cqf-accent)] bg-[var(--cqf-accent)] text-[color:var(--cqf-accent-text)]" : "border-[var(--cqf-border-strong)] bg-[var(--cqf-surface)] text-[color:var(--cqf-text-secondary)]")}>
              {label}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-[color:var(--cqf-text-secondary)]">
        {days.length ? `${days.length} day${days.length === 1 ? "" : "s"} per week. Select at least one day.` : value ? `Current schedule: ${value}. Select programming days to update it.` : "No schedule specified. Select programming days to set it."}
      </p>
    </fieldset>
  );
}
