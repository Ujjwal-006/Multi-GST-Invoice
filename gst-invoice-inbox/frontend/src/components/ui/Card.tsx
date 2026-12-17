import type { ReactNode } from "react";

interface CardProps {
  children: ReactNode;
  tone?: "white" | "soft" | "lavender" | "obsidian";
  className?: string;
}

const TONE_MAP = {
  white: "bg-white border border-[#EBEBF2] text-[#14131A] obisoft-card-shadow",
  soft: "bg-[#F7F7FB] border border-[#EBEBF2] text-[#14131A]",
  lavender: "bg-[#E3E5FC] border border-[#D4D7F8] text-[#14131A]",
  obsidian: "bg-[#14131A] border border-white/10 text-white",
};

/**
 * Rounded surface card matching the 16-20px radius Obisoft aesthetic.
 */
export function Card({ children, tone = "white", className = "" }: CardProps) {
  return <section className={`rounded-2xl ${TONE_MAP[tone]} ${className}`}>{children}</section>;
}

interface StatCardProps {
  label: string;
  value: string | number;
  icon: ReactNode;
  tone?: "lavender" | "soft" | "white";
  subtitle?: string;
  onClick?: () => void;
  active?: boolean;
}

/**
 * Metric tile inspired by the Obisoft 2x2 analytics KPI tiles.
 */
export function StatCard({
  label,
  value,
  icon,
  tone = "soft",
  subtitle,
  onClick,
  active = false,
}: StatCardProps) {
  const baseTone =
    tone === "lavender"
      ? "bg-[#E3E5FC] border-[#D3D6FA]"
      : tone === "white"
        ? "bg-white border-[#EBEBF2] obisoft-card-shadow"
        : "bg-[#F7F7FB] border-[#EBEBF2]";

  const interactive = onClick
    ? "cursor-pointer hover:-translate-y-0.5 hover:border-[#14131A]/25 hover:shadow-md active:translate-y-0"
    : "";

  const ringClass = active ? "ring-2 ring-[#14131A]" : "";

  const content = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span
          className={`inline-flex h-9 w-9 items-center justify-center rounded-xl ${
            tone === "lavender" ? "bg-white/80 text-[#14131A]" : "bg-white text-[#14131A] shadow-2xs"
          }`}
        >
          {icon}
        </span>
        {subtitle && (
          <span className="rounded-full bg-white/75 px-2 py-0.5 text-[10px] font-semibold text-[#7C7C8A]">
            {subtitle}
          </span>
        )}
      </div>
      <div className="mt-4">
        <div className="text-xs font-medium text-[#7C7C8A]">{label}</div>
        <div className="mt-1 font-mono text-2xl font-bold tracking-tight text-[#14131A] tabular-nums">
          {value}
        </div>
      </div>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`w-full rounded-2xl border p-4 text-left transition-all duration-150 ${baseTone} ${interactive} ${ringClass}`}
      >
        {content}
      </button>
    );
  }

  return (
    <div className={`rounded-2xl border p-4 ${baseTone} ${ringClass}`}>
      {content}
    </div>
  );
}

interface SectionHeaderProps {
  title: string;
  description?: string;
  actions?: ReactNode;
}

/**
 * Consistent page/section heading bar with optional right-aligned controls.
 */
export function SectionHeader({ title, description, actions }: SectionHeaderProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-lg font-bold tracking-tight text-[#14131A] sm:text-xl">{title}</h2>
        {description && <p className="mt-0.5 text-xs text-[#7C7C8A]">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function PageContainer({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`space-y-6 ${className}`}>{children}</div>;
}
