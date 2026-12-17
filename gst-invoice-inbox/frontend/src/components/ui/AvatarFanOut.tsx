import { useEffect, useState } from "react";

export interface FanOutAvatarItem {
  id: string;
  initials: string;
  label: string;
  shortLabel?: string;
  sublabel?: string;
  color: string;
}

interface AvatarFanOutProps {
  items: FanOutAvatarItem[];
  activeId: string;
  onSelect: (id: string) => void;
  size?: number;
  alwaysOpen?: boolean;
  darkSurface?: boolean;
  compact?: boolean;
  hintText?: string;
}

/**
 * Stacked card-hand avatar switcher that fans out with spring physics on hover/focus/tap.
 */
export function AvatarFanOut({
  items,
  activeId,
  onSelect,
  size = 42,
  alwaysOpen = false,
  darkSurface = false,
  compact = false,
  hintText = "Hover or tap to fan out",
}: AvatarFanOutProps) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [mountedOpen, setMountedOpen] = useState(false);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!alwaysOpen) {
      setMountedOpen(false);
      return;
    }
    const raf = requestAnimationFrame(() => setMountedOpen(true));
    return () => cancelAnimationFrame(raf);
  }, [alwaysOpen]);

  if (items.length === 0) return null;

  const isOpen = alwaysOpen ? mountedOpen : hovered || pinned;
  const activeIdx = Math.max(
    0,
    items.findIndex((i) => i.id === activeId)
  );
  const activeItem = items[activeIdx] || items[0];
  const mid = (items.length - 1) / 2;

  const collapsedStep = Math.round(size * 0.44);
  const expandedStep = size + (compact ? 12 : 20);
  const collapsedWidth = size + Math.max(0, items.length - 1) * collapsedStep;
  const expandedWidth = size + Math.max(0, items.length - 1) * expandedStep;
  const ringColor = darkSurface ? "#1B1A26" : "var(--bg-main)";

  return (
    <div
      className="flex flex-col gap-2"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => {
        setHovered(false);
        setHoveredIdx(null);
      }}
      onFocus={() => setHovered(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setHovered(false);
          setHoveredIdx(null);
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-3">
        <div
          className="avatar-fan-track relative shrink-0"
          style={{
            width: `${isOpen ? expandedWidth : collapsedWidth}px`,
            height: `${size + (isOpen && !compact ? 24 : compact ? 20 : 8)}px`,
          }}
        >
          {items.map((item, idx) => {
            const isActive = item.id === activeId;
            const isHoverThis = hoveredIdx === idx;
            const tx = isOpen ? idx * expandedStep : idx * collapsedStep;
            const arcLift = isOpen
              ? -Math.sin((idx / Math.max(1, items.length - 1)) * Math.PI) * (compact ? 3 : 5)
              : Math.abs(idx - mid) * 2;
            const ty = isHoverThis
              ? compact
                ? -5
                : -8
              : isActive && !isOpen
                ? -2
                : arcLift;
            const rot = isHoverThis ? 0 : isOpen ? (idx - mid) * 1.5 : (idx - mid) * 8;
            const sc = isHoverThis ? 1.14 : isActive ? 1.06 : isOpen ? 1 : 0.95;
            const zIndex = isHoverThis ? 30 : isActive ? 20 : items.length - idx;
            const delayMs = isOpen ? idx * 45 : (items.length - 1 - idx) * 25;

            return (
              <div
                key={item.id}
                className="avatar-fan-item absolute top-1 left-0 flex flex-col items-center"
                style={{
                  width: `${size}px`,
                  transform: `translate3d(${tx}px, ${ty}px, 0) rotate(${rot}deg) scale(${sc})`,
                  transitionDelay: `${delayMs}ms`,
                  zIndex,
                }}
              >
                <button
                  type="button"
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  onClick={() => {
                    if (!isOpen && !alwaysOpen) {
                      setPinned(true);
                      return;
                    }
                    onSelect(item.id);
                    if (!alwaysOpen) setPinned(false);
                  }}
                  title={`${item.label}${item.sublabel ? ` • ${item.sublabel}` : ""}`}
                  aria-label={`Select ${item.label}`}
                  aria-pressed={isActive}
                  style={{
                    width: `${size}px`,
                    height: `${size}px`,
                    backgroundColor: item.color,
                    boxShadow: isActive
                      ? `0 0 0 2.5px ${ringColor}, 0 0 0 4.5px var(--accent-periwinkle-strong)`
                      : `0 0 0 2.5px ${ringColor}, 0 6px 14px -4px rgba(0, 0, 0, 0.25)`,
                  }}
                  className="keep-dark-text relative flex items-center justify-center rounded-full text-[11px] font-extrabold cursor-pointer focus:outline-none"
                >
                  {item.initials}
                  {isActive && (
                    <span
                      className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full bg-[#169C57]"
                      style={{ boxShadow: `0 0 0 2px ${ringColor}` }}
                    />
                  )}
                </button>
                <span
                  className={`avatar-fan-label pointer-events-none mt-1.5 text-[10px] font-bold whitespace-nowrap ${
                    darkSurface ? "text-white/90" : "text-[#14131A]"
                  }`}
                  style={{
                    opacity: isOpen ? 1 : 0,
                    transform: isOpen ? "translateY(0)" : "translateY(-4px)",
                    transitionDelay: isOpen ? `${idx * 55 + 40}ms` : "0ms",
                  }}
                >
                  {item.shortLabel || item.label}
                </span>
              </div>
            );
          })}
        </div>

        {!isOpen && !alwaysOpen && activeItem && (
          <button
            type="button"
            onClick={() => setPinned(true)}
            className="min-w-0 text-left cursor-pointer focus:outline-none"
          >
            <div
              className={`truncate text-xs font-bold ${
                darkSurface ? "text-white" : "text-[#14131A]"
              }`}
            >
              {activeItem.label}
            </div>
            <div
              className={`truncate text-[10px] font-medium ${
                darkSurface ? "text-white/60" : "text-[#7C7C8A]"
              }`}
            >
              {activeItem.sublabel || hintText}
            </div>
          </button>
        )}
      </div>

      {isOpen && activeItem && !alwaysOpen && !compact && (
        <div
          className={`flex items-center gap-1.5 text-[10px] font-semibold ${
            darkSurface ? "text-white/65" : "text-[#7C7C8A]"
          }`}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-[#169C57]" />
          Active:{" "}
          <span className={darkSurface ? "font-bold text-white" : "font-bold text-[#14131A]"}>
            {activeItem.label}
          </span>
          {activeItem.sublabel ? <span>• {activeItem.sublabel}</span> : null}
        </div>
      )}
    </div>
  );
}
