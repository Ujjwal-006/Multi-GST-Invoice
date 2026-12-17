import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { Moon, Sun } from "lucide-react";

export type ThemeMode = "light" | "dark";

interface WipeState {
  mode: "ink" | "radial";
  x: number;
  y: number;
  r: number;
  vw: number;
  vh: number;
  seed: number;
  color: string;
  key: number;
}

export function useThemeWipe() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem("gst-inbox-theme") === "dark" ? "dark" : "light";
    } catch {
      return "light";
    }
  });
  const [wipeOverlay, setWipeOverlay] = useState<WipeState | null>(null);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("gst-inbox-theme", theme);
    } catch {
      // Ignore storage failures
    }
  }, [theme]);

  useEffect(() => {
    return () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  const toggleTheme = useCallback(
    (event?: MouseEvent<HTMLButtonElement>) => {
      const nextTheme: ThemeMode = theme === "dark" ? "light" : "dark";
      const rect = event?.currentTarget?.getBoundingClientRect?.();
      const x = rect ? rect.left + rect.width / 2 : window.innerWidth - 40;
      const y = rect ? rect.top + rect.height / 2 : 32;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const maxRadius = Math.hypot(Math.max(x, vw - x), Math.max(y, vh - y));

      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];

      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
      if (reduced) {
        setTheme(nextTheme);
        document.documentElement.setAttribute("data-theme", nextTheme);
        return;
      }

      if (nextTheme === "dark") {
        const seed = Math.floor(Math.random() * 90) + 5;
        setWipeOverlay({
          mode: "ink",
          x,
          y,
          r: maxRadius,
          vw,
          vh,
          seed,
          color: "#09090D",
          key: Date.now(),
        });
        const tFlip = window.setTimeout(() => {
          setTheme("dark");
          document.documentElement.setAttribute("data-theme", "dark");
        }, 520);
        const tDone = window.setTimeout(() => setWipeOverlay(null), 1080);
        timersRef.current = [tFlip, tDone];
        return;
      }

      setWipeOverlay({
        mode: "radial",
        x,
        y,
        r: maxRadius,
        vw,
        vh,
        seed: 1,
        color: "#E8E8F0",
        key: Date.now(),
      });
      const tFlip = window.setTimeout(() => {
        setTheme("light");
        document.documentElement.setAttribute("data-theme", "light");
      }, 240);
      const tDone = window.setTimeout(() => setWipeOverlay(null), 640);
      timersRef.current = [tFlip, tDone];
    },
    [theme]
  );

  return { theme, toggleTheme, wipeOverlay };
}

function InkWipeOverlay({ overlay }: { overlay: WipeState }) {
  const { x, y, r, vw, vh, seed, key } = overlay;
  const filterId = `ink-bleed-${key}`;
  const droplets = useMemo(
    () => [
      { dx: -r * 0.24, dy: r * 0.14, rad: r * 0.12, delay: "60ms" },
      { dx: -r * 0.34, dy: r * 0.28, rad: r * 0.08, delay: "95ms" },
      { dx: -r * 0.14, dy: r * 0.36, rad: r * 0.1, delay: "120ms" },
      { dx: r * 0.16, dy: r * 0.26, rad: r * 0.09, delay: "85ms" },
      { dx: -r * 0.45, dy: r * 0.06, rad: r * 0.07, delay: "140ms" },
      { dx: -r * 0.26, dy: -r * 0.18, rad: r * 0.08, delay: "110ms" },
      { dx: -r * 0.56, dy: r * 0.38, rad: r * 0.11, delay: "160ms" },
      { dx: r * 0.08, dy: r * 0.48, rad: r * 0.12, delay: "130ms" },
    ],
    [r]
  );

  return (
    <svg
      className="ink-wipe-svg"
      viewBox={`0 0 ${vw} ${vh}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <filter id={filterId} x="-35%" y="-35%" width="170%" height="170%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.011"
            numOctaves="4"
            seed={seed}
            result="noise"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="noise"
            scale={Math.min(180, r * 0.16)}
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
        <radialGradient id={`${filterId}-halo`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#1B1E4B" stopOpacity="0.95" />
          <stop offset="72%" stopColor="#282C6A" stopOpacity="0.72" />
          <stop offset="100%" stopColor="#5F66F2" stopOpacity="0" />
        </radialGradient>
      </defs>

      <g filter={`url(#${filterId})`}>
        <g transform={`translate(${x} ${y})`}>
          <g className="ink-halo-group">
            <circle r={r * 1.12} fill={`url(#${filterId}-halo)`} />
          </g>
          <g className="ink-core-group">
            <circle r={r * 1.02} fill="#09090D" />
          </g>
          <g className="ink-lobe-a" transform={`translate(${-r * 0.08} ${r * 0.06})`}>
            <circle r={r * 0.94} fill="#0B0B11" />
          </g>
          <g className="ink-lobe-b" transform={`translate(${r * 0.05} ${r * 0.08})`}>
            <circle r={r * 0.9} fill="#09090D" />
          </g>
          <circle className="ink-ripple-ring" r={r * 0.42} fill="none" stroke="#5F66F2" />
          {droplets.map((d, idx) => (
            <g
              key={idx}
              className="ink-droplet-group"
              style={
                {
                  "--dx": `${d.dx}px`,
                  "--dy": `${d.dy}px`,
                  animationDelay: d.delay,
                } as React.CSSProperties
              }
            >
              <circle r={d.rad} fill="#0B0B11" />
            </g>
          ))}
        </g>
      </g>
    </svg>
  );
}

export function ThemeWipeOverlay({ wipe }: { wipe: WipeState | null }) {
  if (!wipe) return null;
  if (wipe.mode === "ink") {
    return <InkWipeOverlay key={wipe.key} overlay={wipe} />;
  }
  return (
    <div
      key={wipe.key}
      className="theme-wipe-overlay"
      style={
        {
          "--wipe-x": `${wipe.x}px`,
          "--wipe-y": `${wipe.y}px`,
          "--wipe-r": `${wipe.r}px`,
          background: wipe.color,
        } as React.CSSProperties
      }
      aria-hidden="true"
    />
  );
}

interface ThemeWipeButtonProps {
  theme: ThemeMode;
  onToggle: (event: MouseEvent<HTMLButtonElement>) => void;
  className?: string;
}

export function ThemeWipeButton({ theme, onToggle, className = "" }: ThemeWipeButtonProps) {
  const isDark = theme === "dark";
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={isDark ? "Switch to light mode" : "Switch to night mode (ink bleed)"}
      title={isDark ? "Switch to Light Mode" : "Switch to Night Mode (Ink Bleed)"}
      className={`relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#EBEBF2] bg-[#F7F7FB] text-[#14131A] transition-colors hover:border-[#5F66F2] cursor-pointer ${className}`}
    >
      <span
        className={`ease-fintech absolute transition-all duration-500 ${
          isDark ? "rotate-0 scale-100 opacity-100" : "-rotate-90 scale-50 opacity-0"
        }`}
      >
        <Sun className="h-4 w-4 text-[#F0B44C]" />
      </span>
      <span
        className={`ease-fintech absolute transition-all duration-500 ${
          isDark ? "rotate-90 scale-50 opacity-0" : "rotate-0 scale-100 opacity-100"
        }`}
      >
        <Moon className="h-4 w-4 text-[#14131A]" />
      </span>
    </button>
  );
}
