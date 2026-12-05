import { MonitorSmartphone } from "lucide-react";
import { useState } from "react";

import { revokeTrustedDevices } from "../../api/security";
import { Button } from "../ui/Button";
import { Notice } from "../ui/Notice";
import {
  securityCardClassName,
  securityIconClassName,
} from "./securityStyles";

interface TrustedDevicesCardProps {
  darkMode: boolean;
}

export function TrustedDevicesCard({ darkMode }: TrustedDevicesCardProps) {
  const [isRevoking, setIsRevoking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleRevoke = async () => {
    setIsRevoking(true);
    setMessage(null);
    setError(null);

    try {
      const result = await revokeTrustedDevices();

      setMessage(
        result.trusted_devices_revoked === 1
          ? "1 remembered device was revoked."
          : `${result.trusted_devices_revoked} remembered devices were revoked.`
      );
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Unable to revoke remembered devices."
      );
    } finally {
      setIsRevoking(false);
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
          <MonitorSmartphone aria-hidden="true" className="h-4 w-4" />
        </div>

        <div>
          <h3 className="text-base font-semibold">Remembered Devices</h3>

          <p
            className="mt-1 text-[13px] text-[color:var(--cqf-text-secondary)]"
          >
            Devices remembered during MFA can skip the authentication code for
            30 days after your password is verified.
          </p>
        </div>
      </div>

      <p
        className="mb-4 text-[13px] text-[color:var(--cqf-text)]"
      >
        Revoke all remembered devices if you no longer recognize or trust a
        device. Your current CareQFlow session will remain signed in.
      </p>

      {message && (
        <div className="mb-4">
          <Notice tone="success">{message}</Notice>
        </div>
      )}

      {error && (
        <div className="mb-4">
          <Notice tone="danger">{error}</Notice>
        </div>
      )}

      <Button
        type="button"
        onClick={() => void handleRevoke()}
        disabled={isRevoking}
        variant="danger"
      >
        {isRevoking ? "Revoking..." : "Revoke remembered devices"}
      </Button>
    </section>
  );
}
