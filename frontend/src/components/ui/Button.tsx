import type { ComponentPropsWithRef } from "react";
import { cn } from "../../utils/cn";

type ButtonVariant = "primary" | "secondary" | "danger" | "danger-solid";

interface ButtonProps extends ComponentPropsWithRef<"button"> {
  variant?: ButtonVariant;
}

const variants: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-[var(--cqf-accent)] text-[color:var(--cqf-accent-text)] hover:bg-[var(--cqf-accent-hover)]",
  secondary:
    "border-[var(--cqf-border-strong)] bg-[var(--cqf-surface)] text-[color:var(--cqf-text)] hover:bg-[var(--cqf-surface-hover)]",
  danger:
    "border-[var(--cqf-danger)] bg-[var(--cqf-surface)] text-[color:var(--cqf-danger)] hover:bg-[var(--cqf-danger-surface)]",
  "danger-solid":
    "border-transparent bg-[var(--cqf-danger)] text-[color:var(--cqf-surface)] enabled:hover:opacity-90",
};

export function Button({
  variant = "secondary",
  type = "button",
  className,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      className={cn(
        "inline-flex min-h-[var(--cqf-control-height)] items-center justify-center gap-2",
        "rounded-[var(--cqf-radius-sm)] border px-3 py-1.5 text-[13px] font-medium",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--cqf-focus)]",
        "disabled:cursor-not-allowed disabled:opacity-50",
        variants[variant],
        className
      )}
    />
  );
}
