interface BrandLogoProps {
  variant?: "light" | "dark";
  showSubtitle?: boolean;
  compact?: boolean;
  pillBadge?: boolean;
}

/**
 * Geometric circular ring brand mark inspired by the Obisoft reference sidebar.
 */
export function BrandLogo({
  variant = "dark",
  showSubtitle = false,
  compact = false,
  pillBadge = false,
}: BrandLogoProps) {
  const isDarkSurface = variant === "dark";

  const badgeBg = pillBadge
    ? "rounded-full bg-white text-[#14131A]"
    : `rounded-xl ${isDarkSurface ? "bg-white/10" : "bg-[#14131A]"}`;

  const ringStroke = pillBadge ? "#14131A" : "#FFFFFF";
  const dotFill = pillBadge ? "#5F66F2" : "#E3E5FC";

  return (
    <div className="inline-flex items-center gap-3 select-none">
      <div
        className={`relative flex h-9 w-9 shrink-0 items-center justify-center ${badgeBg}`}
        aria-hidden="true"
      >
        <svg viewBox="0 0 28 28" className="h-5 w-5" fill="none">
          <circle
            cx="14"
            cy="14"
            r="8.5"
            stroke={ringStroke}
            strokeWidth="3.5"
          />
          <circle cx="20.5" cy="7.5" r="3" fill={dotFill} />
        </svg>
      </div>
      {!compact && (
        <div className="leading-tight">
          <div
            className={`text-sm font-bold tracking-tight ${
              isDarkSurface ? "text-white" : "text-[#14131A]"
            }`}
          >
            GST Inbox
          </div>
          {showSubtitle && (
            <div
              className={`text-[11px] font-medium ${
                isDarkSurface ? "text-[#9A9AA8]" : "text-[#7C7C8A]"
              }`}
            >
              CA Purchase Register
            </div>
          )}
        </div>
      )}
    </div>
  );
}
