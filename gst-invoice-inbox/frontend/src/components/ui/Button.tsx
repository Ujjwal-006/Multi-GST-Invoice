import type { ButtonHTMLAttributes, ReactNode } from "react";

type ButtonVariant = "primary" | "secondary" | "lavender" | "mint" | "danger" | "ghost";
type ButtonSize = "sm" | "md" | "lg";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-[#14131A] text-white hover:bg-[#23222E] active:scale-[0.99] disabled:bg-[#EBEBF2] disabled:text-[#7C7C8A]",
  secondary:
    "border border-[#EBEBF2] bg-white text-[#14131A] hover:border-[#D4D4E2] hover:bg-[#F7F7FB] disabled:opacity-50",
  lavender:
    "bg-[#E3E5FC] text-[#14131A] hover:bg-[#D5D8FA] disabled:opacity-50",
  mint:
    "bg-[#B5EAC9] text-[#14131A] hover:bg-[#A3E2BB] disabled:bg-[#EBEBF2] disabled:text-[#7C7C8A]",
  danger:
    "border border-[#DF5353]/25 bg-[#FDECEC] text-[#B42C2C] hover:bg-[#FADADA] disabled:opacity-50",
  ghost:
    "text-[#7C7C8A] hover:bg-[#F7F7FB] hover:text-[#14131A] disabled:opacity-50",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "px-3 py-1.5 text-xs rounded-xl gap-1.5",
  md: "px-4 py-2 text-xs sm:text-sm rounded-xl gap-2",
  lg: "px-5 py-2.5 text-sm rounded-full gap-2",
};

/**
 * Primary reusable button following Obisoft surface and pill proportions.
 */
export function Button({
  variant = "primary",
  size = "md",
  className = "",
  type = "button",
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center font-semibold transition-all duration-150 cursor-pointer disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "neutral" | "dark" | "lavender";
  label: string;
  children: ReactNode;
}

/**
 * Compact square/circular icon button for toolbars and card headers.
 */
export function IconButton({
  variant = "neutral",
  label,
  className = "",
  type = "button",
  children,
  ...props
}: IconButtonProps) {
  const styles =
    variant === "dark"
      ? "bg-[#14131A] text-white hover:bg-[#23222E]"
      : variant === "lavender"
        ? "bg-[#E3E5FC] text-[#14131A] hover:bg-[#D5D8FA]"
        : "border border-[#EBEBF2] bg-white text-[#14131A] hover:bg-[#F7F7FB]";

  return (
    <button
      type={type}
      aria-label={label}
      title={props.title ?? label}
      className={`inline-flex h-8 w-8 items-center justify-center rounded-xl transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 ${styles} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
