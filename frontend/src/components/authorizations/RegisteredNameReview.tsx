import { findRegisteredName, suggestRegisteredName } from "../../utils/registeredNames";
import { Button } from "../ui/Button";

interface RegisteredNameReviewProps {
  label: "Facility" | "Insurance";
  value: string;
  options: readonly string[];
  disabled?: boolean;
  onChoose: (value: string) => void;
}

export function RegisteredNameReview({
  label,
  value,
  options,
  disabled,
  onChoose,
}: RegisteredNameReviewProps) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const matched = findRegisteredName(trimmed, options);
  if (matched) {
    return (
      <Button disabled={disabled} onClick={() => onChoose(matched)}>
        Use registered {label.toLowerCase()}
      </Button>
    );
  }
  const suggestion = suggestRegisteredName(trimmed, options, label === "Insurance" ? "insurance" : "facility");
  return (
    <div className="min-w-0 space-y-2 break-words text-xs text-[color:var(--cqf-warning)]">
      <p>{label} “{trimmed}” is not registered in Settings.</p>
      {suggestion && <p>Did you mean “{suggestion}”?</p>}
      <p>Keeping the original name does not add it to Settings. Saving the authorization creates an Admin alert if one is not already pending.</p>
      <div className="flex flex-wrap gap-2">
        {suggestion && (
          <Button disabled={disabled} onClick={() => onChoose(suggestion)}>
            Yes, use {suggestion}
          </Button>
        )}
        <Button variant="primary" disabled={disabled} onClick={() => onChoose(trimmed)}>
          {suggestion ? "No, keep" : "Use unregistered"} {label.toLowerCase()}
        </Button>
      </div>
    </div>
  );
}
