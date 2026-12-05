import { ShieldCheck } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState, type SubmitEvent } from "react";

import {
  confirmMfaEnrollment,
  fetchMfaStatus,
  startMfaEnrollment,
} from "../../api/security";
import { cn } from "../../utils/cn";
import { Button } from "../ui/Button";
import { Notice } from "../ui/Notice";
import {
  securityCardClassName,
  securityIconClassName,
  securityInputClassName,
} from "./securityStyles";

interface MfaEnrollmentCardProps {
  darkMode: boolean;
  mfaEnabled: boolean;
  onMfaEnabledChange: (enabled: boolean) => void;
}

export function MfaEnrollmentCard({
  darkMode,
  mfaEnabled,
  onMfaEnabledChange,
}: MfaEnrollmentCardProps) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [confirmationCode, setConfirmationCode] = useState("");
  const [manualSecret, setManualSecret] = useState<string | null>(null);
  const [provisioningUri, setProvisioningUri] = useState<string | null>(null);
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState<string | null>(null);
  const [enrollmentPending, setEnrollmentPending] = useState(false);
  const [hasCopiedSecret, setHasCopiedSecret] = useState(false);
  const [hasCopiedUri, setHasCopiedUri] = useState(false);
  const [isLoadingStatus, setIsLoadingStatus] = useState(true);
  const [isStartingEnrollment, setIsStartingEnrollment] = useState(false);
  const [isConfirmingEnrollment, setIsConfirmingEnrollment] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;

    async function loadMfaStatus() {
      setIsLoadingStatus(true);
      setError(null);

      try {
        const status = await fetchMfaStatus();

        if (isMounted) {
          onMfaEnabledChange(status.enabled);
          setEnrollmentPending(status.enrollment_pending);
        }
      } catch (caughtError) {
        if (isMounted) {
          setError(
            caughtError instanceof Error
              ? caughtError.message
              : "Unable to load MFA status."
          );
        }
      } finally {
        if (isMounted) {
          setIsLoadingStatus(false);
        }
      }
    }

    void loadMfaStatus();

    return () => {
      isMounted = false;
    };
  }, [onMfaEnabledChange]);

  useEffect(() => {
    let isMounted = true;

    async function generateQrCode() {
      if (!provisioningUri) {
        setQrCodeDataUrl(null);
        return;
      }

      try {
        const dataUrl = await QRCode.toDataURL(provisioningUri, {
          margin: 2,
          scale: 6,
          errorCorrectionLevel: "M",
        });

        if (isMounted) {
          setQrCodeDataUrl(dataUrl);
        }
      } catch {
        if (isMounted) {
          setQrCodeDataUrl(null);
          setError(
            "Unable to generate the QR code. Use the manual secret instead."
          );
        }
      }
    }

    void generateQrCode();

    return () => {
      isMounted = false;
    };
  }, [provisioningUri]);

  const handleStartEnrollment = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setMessage(null);
    setHasCopiedSecret(false);
    setHasCopiedUri(false);
    setIsStartingEnrollment(true);

    try {
      const enrollment = await startMfaEnrollment(currentPassword);

      setManualSecret(enrollment.secret);
      setProvisioningUri(enrollment.provisioning_uri);
      setEnrollmentPending(true);
      setCurrentPassword("");
      setConfirmationCode("");
      setMessage(
        "MFA setup started. Add the manual secret to your authenticator app, then enter the current 6-digit code."
      );
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Unable to start MFA enrollment."
      );
    } finally {
      setIsStartingEnrollment(false);
    }
  };

  const handleConfirmEnrollment = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setMessage(null);
    setIsConfirmingEnrollment(true);

    try {
      const result = await confirmMfaEnrollment(confirmationCode);

      onMfaEnabledChange(result.enabled);
      setEnrollmentPending(false);
      setManualSecret(null);
      setProvisioningUri(null);
      setQrCodeDataUrl(null);
      setConfirmationCode("");
      setMessage(null);
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Unable to confirm MFA enrollment."
      );
    } finally {
      setIsConfirmingEnrollment(false);
    }
  };

  const handleCopySecret = async () => {
    if (!manualSecret) {
      return;
    }

    try {
      await navigator.clipboard.writeText(manualSecret);
      setHasCopiedSecret(true);
    } catch {
      setError(
        "Unable to copy the manual secret. Select and copy it manually."
      );
    }
  };

  const handleCopyUri = async () => {
    if (!provisioningUri) {
      return;
    }

    try {
      await navigator.clipboard.writeText(provisioningUri);
      setHasCopiedUri(true);
    } catch {
      setError("Unable to copy the setup URI. Select and copy it manually.");
    }
  };

  return (
    <section
      data-cqf-theme={darkMode ? "dark" : "light"}
      className={securityCardClassName}
    >
      <div className="mb-4 flex items-start gap-3">
        <div
          className={cn(
            mfaEnabled
              ? "shrink-0 rounded-[var(--cqf-radius-sm)] bg-[var(--cqf-success-surface)] p-2 text-[color:var(--cqf-success)]"
              : securityIconClassName
          )}
        >
          <ShieldCheck aria-hidden="true" className="h-4 w-4" />
        </div>

        <div>
          <h3 className="text-base font-semibold">Multi-factor authentication</h3>
          <p
            className="mt-1 text-[13px] text-[color:var(--cqf-text-secondary)]"
          >
            Add an authenticator app code requirement when signing in.
          </p>
        </div>
      </div>

      <div
        className={cn(
          "mb-4 rounded-[var(--cqf-radius-sm)] border px-3 py-2 text-[13px]",
          mfaEnabled
            ? "cqf-tone-success cqf-tone-panel"
            : "cqf-tone-neutral cqf-tone-panel"
        )}
      >
        {isLoadingStatus
          ? "Checking MFA status..."
          : mfaEnabled
          ? "MFA is enabled for your account."
          : enrollmentPending
          ? "MFA enrollment is pending confirmation."
          : "MFA is not enabled for your account."}
      </div>

      {message && (
        <div className="mb-4">
          <Notice>{message}</Notice>
        </div>
      )}

      {error && (
        <div className="mb-4">
          <Notice tone="danger">{error}</Notice>
        </div>
      )}

      {!mfaEnabled && !manualSecret && (
        <form className="space-y-4" onSubmit={handleStartEnrollment}>
          <div>
            <label
              htmlFor="mfa-current-password"
              className="mb-1 block text-[13px] font-medium"
            >
              Current password
            </label>

            <input
              id="mfa-current-password"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              disabled={isStartingEnrollment}
              required
              className={`w-full ${securityInputClassName}`}
            />
          </div>

          <Button
            type="submit"
            disabled={isStartingEnrollment}
            variant="primary"
          >
            {isStartingEnrollment ? "Starting setup..." : "Enable MFA"}
          </Button>
        </form>
      )}

      {!mfaEnabled && manualSecret && provisioningUri && (
        <div className="space-y-5">
          <div
            className="rounded-[var(--cqf-radius-md)] border border-[var(--cqf-border)] bg-[var(--cqf-surface-subtle)] p-4"
          >
            <h4 className="text-sm font-semibold">
              Add CareQFlow to your authenticator app
            </h4>

            <div
              className="mt-4 rounded-[var(--cqf-radius-md)] border border-[var(--cqf-border)] bg-[var(--cqf-surface)] p-4 text-center"
            >
              <p className="text-sm font-semibold">Scan QR code</p>

              <p
                className="mt-1 text-xs text-[color:var(--cqf-text-secondary)]"
              >
                Open your authenticator app and scan this code to add CareQFlow.
              </p>

              <div className="mt-4 flex justify-center">
                {qrCodeDataUrl ? (
                  <img
                    src={qrCodeDataUrl}
                    alt="CareQFlow MFA setup QR code"
                    className="h-48 w-48 rounded-[var(--cqf-radius-sm)] bg-white p-2"
                  />
                ) : (
                  <div
                    className="flex h-48 w-48 items-center justify-center rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border)] bg-[var(--cqf-surface-subtle)] text-[13px] text-[color:var(--cqf-text-secondary)]"
                  >
                    Generating QR code...
                  </div>
                )}
              </div>
            </div>

            <ol
              className="mt-3 list-decimal space-y-2 pl-5 text-[13px] text-[color:var(--cqf-text)]"
            >
              <li>Choose the option to scan a QR code.</li>
              <li>Scan the CareQFlow QR code below.</li>
              <li>If scanning does not work, use the manual secret instead.</li>
              <li>Submit the current 6-digit code to finish setup.</li>
            </ol>

            <div className="mt-4 space-y-3">
              <div>
                <label
                  htmlFor="mfa-manual-secret"
                  className="mb-1 block text-[13px] font-medium"
                >
                  Manual secret
                </label>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id="mfa-manual-secret"
                    type="text"
                    readOnly
                    value={manualSecret}
                    className={`min-w-0 flex-1 font-mono ${securityInputClassName}`}
                    onFocus={(event) => event.currentTarget.select()}
                  />

                  <Button
                    type="button"
                    onClick={() => void handleCopySecret()}
                  >
                    {hasCopiedSecret ? "Copied" : "Copy secret"}
                  </Button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="mfa-provisioning-uri"
                  className="mb-1 block text-[13px] font-medium"
                >
                  Setup URI
                </label>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id="mfa-provisioning-uri"
                    type="text"
                    readOnly
                    value={provisioningUri}
                    className={`min-w-0 flex-1 font-mono ${securityInputClassName}`}
                    onFocus={(event) => event.currentTarget.select()}
                  />

                  <Button
                    type="button"
                    onClick={() => void handleCopyUri()}
                  >
                    {hasCopiedUri ? "Copied" : "Copy URI"}
                  </Button>
                </div>
              </div>
            </div>
          </div>

          <form className="space-y-4" onSubmit={handleConfirmEnrollment}>
            <div>
              <label
                htmlFor="mfa-confirmation-code"
                className="mb-1 block text-[13px] font-medium"
              >
                Authentication code
              </label>

              <input
                id="mfa-confirmation-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={confirmationCode}
                onChange={(event) =>
                  setConfirmationCode(event.target.value.trim())
                }
                disabled={isConfirmingEnrollment}
                required
                maxLength={6}
                className={`w-full ${securityInputClassName}`}
              />
            </div>

            <Button
              type="submit"
              disabled={isConfirmingEnrollment}
              variant="primary"
            >
              {isConfirmingEnrollment ? "Confirming..." : "Confirm MFA"}
            </Button>
          </form>
        </div>
      )}
    </section>
  );
}
