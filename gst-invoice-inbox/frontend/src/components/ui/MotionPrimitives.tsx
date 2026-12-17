import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  motion,
  useInView,
  useMotionValueEvent,
  useReducedMotion,
  useScroll,
  useTransform,
} from "framer-motion";

const SMOOTH_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function RevealSection({
  children,
  className = "",
  delay = 0,
  direction = "up",
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
  direction?: "up" | "left" | "right" | "none";
}) {
  const prefersReduced = useReducedMotion();
  const offset =
    prefersReduced || direction === "none"
      ? { x: 0, y: 0 }
      : direction === "left"
        ? { x: -24, y: 0 }
        : direction === "right"
          ? { x: 24, y: 0 }
          : { x: 0, y: 20 };

  return (
    <motion.div
      initial={prefersReduced ? { opacity: 1 } : { opacity: 0, ...offset }}
      whileInView={{ opacity: 1, x: 0, y: 0 }}
      viewport={{ once: true, amount: 0.16 }}
      transition={{ duration: prefersReduced ? 0 : 0.55, delay, ease: SMOOTH_EASE }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerGroup({
  children,
  className = "",
  stagger = 0.08,
}: {
  children: ReactNode;
  className?: string;
  stagger?: number;
}) {
  const prefersReduced = useReducedMotion();
  return (
    <motion.div
      initial="hidden"
      whileInView="visible"
      viewport={{ once: true, amount: 0.15 }}
      variants={{
        hidden: {},
        visible: {
          transition: { staggerChildren: prefersReduced ? 0 : stagger },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  const prefersReduced = useReducedMotion();
  return (
    <motion.div
      variants={{
        hidden: prefersReduced ? { opacity: 1 } : { opacity: 0, y: 18 },
        visible: {
          opacity: 1,
          y: 0,
          transition: { duration: prefersReduced ? 0 : 0.5, ease: SMOOTH_EASE },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function CountUpMetric({
  target,
  prefix = "",
  suffix = "",
  decimals = 0,
  locale = "en-IN",
}: {
  target: number;
  prefix?: string;
  suffix?: string;
  decimals?: number;
  locale?: string;
}) {
  const prefersReduced = useReducedMotion();
  const ref = useRef<HTMLSpanElement | null>(null);
  const isInView = useInView(ref, { once: true, amount: 0.4 });
  const [display, setDisplay] = useState(prefersReduced ? target : 0);

  useEffect(() => {
    if (prefersReduced) {
      setDisplay(target);
      return;
    }
    if (!isInView) return;

    let rafId = 0;
    const duration = 900;
    const start = performance.now();

    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(target * eased);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        setDisplay(target);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isInView, target, prefersReduced]);

  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(display);

  return (
    <span ref={ref} className="tabular-nums">
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

export function ParallaxLayer({
  children,
  offset = 32,
  className = "",
}: {
  children: ReactNode;
  offset?: number;
  className?: string;
}) {
  const prefersReduced = useReducedMotion();
  const ref = useRef<HTMLDivElement | null>(null);
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ["start end", "end start"],
  });
  const y = useTransform(scrollYProgress, [0, 1], [-offset, offset]);

  if (prefersReduced || isMobile) {
    return <div className={className}>{children}</div>;
  }

  return (
    <div ref={ref} className={className}>
      <motion.div style={{ y }}>{children}</motion.div>
    </div>
  );
}

interface StickyShowcaseProps {
  stepCount: number;
  renderSticky: (activeStep: number, progress: number) => ReactNode;
  children: (activeStep: number) => ReactNode;
  className?: string;
}

/**
 * Contained two-column sticky storytelling layout.
 * Left column stays anchored via position:sticky while right-hand steps scroll past,
 * then releases cleanly when leaving the section container.
 */
export function StickyShowcase({
  stepCount,
  renderSticky,
  children,
  className = "",
}: StickyShowcaseProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const prefersReduced = useReducedMotion();
  const [activeStep, setActiveStep] = useState(0);
  const [progressValue, setProgressValue] = useState(0);

  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ["start 0.25", "end 0.75"],
  });

  const stickyScale = useTransform(
    scrollYProgress,
    [0, 0.15, 0.85, 1],
    prefersReduced ? [1, 1, 1, 1] : [0.985, 1, 1, 0.99]
  );

  useMotionValueEvent(scrollYProgress, "change", (latest) => {
    const clamped = Math.max(0, Math.min(1, latest));
    setProgressValue(clamped);
    const idx = Math.min(stepCount - 1, Math.floor(clamped * stepCount));
    setActiveStep(idx);
  });

  return (
    <div ref={containerRef} className={`grid grid-cols-1 gap-8 lg:grid-cols-12 ${className}`}>
      <div className="lg:col-span-6 lg:sticky lg:top-24 lg:self-start">
        <motion.div style={{ scale: stickyScale }}>
          {renderSticky(activeStep, progressValue)}
        </motion.div>
      </div>
      <div className="lg:col-span-6">{children(activeStep)}</div>
    </div>
  );
}
