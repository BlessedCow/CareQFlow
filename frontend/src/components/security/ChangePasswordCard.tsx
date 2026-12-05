import { KeyRound } from "lucide-react";
import { useState, type SubmitEvent } from "react";

import { changePassword } from "../../api/security";
import { Button } from "../ui/Button";
import { Notice } from "../ui/Notice";
import {
  securityCardClassName,
  securityIconClassName,
  securityInputClassName,
} from "./securityStyles";

interface ChangePasswordCardProps {
  darkMode: boolean;
  onPasswordChanged: () => void;
}

export function ChangePasswordCard({
  darkMode,
  onPasswordChanged,
}: ChangePasswordCardProps) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmedPassword, setConfirmedPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    if (newPassword !== confirmedPassword) {
      setError("New passwords do not match.");
      return;
    }

    if (currentPassword === newPassword) {
      setError("New password must be different from the current password.");
      return;
    }

    setIsSubmitting(true);

    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmedPassword("");
      onPasswordChanged();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Unable to change password."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section
      data-cqf-theme={darkMode ? "dark" : "light"}
      className={securityCardClassName}
    >
      <div className="mb-4 flex items-start gap-3">
        <div
          className={securityIconClassName}
        >
          <KeyRound aria-hidden="true" className="h-4 w-4" />
        </div>

        <div>
          <h3 className="text-base font-semibold">Change Password</h3>
          <p
            className="mt-1 text-[13px] text-[color:var(--cqf-text-secondary)]"
          >
            Changing your password signs you out of all active CareQFlow
            sessions.
          </p>
        </div>
      </div>

      <form className="space-y-4" onSubmit={handleSubmit}>
        <div>
          <label
            htmlFor="settings-current-password"
            className="mb-1 block text-[13px] font-medium"
          >
            Current password
          </label>

          <input
            id="settings-current-password"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            disabled={isSubmitting}
            required
            className={`w-full ${securityInputClassName}`}
          />
        </div>

        <div>
          <label
            htmlFor="settings-new-password"
            className="mb-1 block text-[13px] font-medium"
          >
            New password
          </label>

          <input
            id="settings-new-password"
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            disabled={isSubmitting}
            required
            className={`w-full ${securityInputClassName}`}
          />
        </div>

        <div>
          <label
            htmlFor="settings-confirm-password"
            className="mb-1 block text-[13px] font-medium"
          >
            Confirm new password
          </label>

          <input
            id="settings-confirm-password"
            type="password"
            autoComplete="new-password"
            value={confirmedPassword}
            onChange={(event) => setConfirmedPassword(event.target.value)}
            disabled={isSubmitting}
            required
            className={`w-full ${securityInputClassName}`}
          />
        </div>

        {error && (
          <Notice tone="danger">{error}</Notice>
        )}

        <Button
          type="submit"
          disabled={isSubmitting}
          variant="primary"
        >
          {isSubmitting ? "Changing password..." : "Change password"}
        </Button>
      </form>
    </section>
  );
}
