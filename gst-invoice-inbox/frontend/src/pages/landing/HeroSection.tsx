import { useEffect, useState, type MouseEvent } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowRight, Menu, Sparkles, X } from "lucide-react";
import { BrandLogo, Button, ThemeWipeButton, type ThemeMode } from "../../components/ui";

interface HeroSectionProps {
  onOpenLogin: () => void;
  onOpenWorkspace: () => void;
  theme: ThemeMode;
  onToggleTheme: (event: MouseEvent<HTMLButtonElement>) => void;
}

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function HeroSection({
  onOpenLogin,
  onOpenWorkspace,
  theme,
  onToggleTheme,
}: HeroSectionProps) {
  const [scrollPct, setScrollPct] = useState(0);
  const [scrolled, setScrolled] = useState(false);
  const [activeNav, setActiveNav] = useState("home");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const prefersReduced = useReducedMotion();

  useEffect(() => {
    let ticking = false;
    const sectionIds = ["home", "workflow", "validation", "architecture", "faq"];
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        setScrollPct(Math.min(100, Math.max(0, (window.scrollY / max) * 100)));
        setScrolled(window.scrollY > 24);

        // Auto-highlight active nav pill based on scroll position
        let current = "home";
        for (const id of sectionIds) {
          const el = document.getElementById(id);
          if (el) {
            const top = el.getBoundingClientRect().top;
            if (top <= 140) current = id;
          }
        }
        setActiveNav(current);

        ticking = false;
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const navLinks = [
    { id: "home", label: "Home" },
    { id: "workflow", label: "Workflow" },
    { id: "validation", label: "Validation" },
    { id: "architecture", label: "Architecture" },
    { id: "faq", label: "FAQ" },
  ];

  return (
    <div id="home">
      {/* Fixed Top Glassmorphic Navbar (stays anchored from top to bottom of page) */}
      <header
        className={`fixed inset-x-0 top-0 z-50 transition-all duration-300 ${
          scrolled
            ? "border-b border-[#EBEBF2] bg-white/90 py-0 backdrop-blur-md shadow-[0_6px_24px_rgba(20,19,26,0.06)]"
            : "bg-[#E8E8F0]/90 py-1.5 backdrop-blur-sm"
        }`}
      >
        <div className="flex h-14 w-full items-center justify-between gap-4 px-4 sm:px-8 lg:px-12">
          <a
            href="#home"
            onClick={() => setActiveNav("home")}
            className="shrink-0 focus:outline-none"
          >
            <BrandLogo variant={theme === "dark" ? "dark" : "light"} />
          </a>

          <nav
            className="hidden items-center gap-1 rounded-full border border-[#EBEBF2] bg-white/85 p-1 md:flex"
            aria-label="Primary"
          >
            {navLinks.map((n) => (
              <a
                key={n.id}
                href={`#${n.id}`}
                onClick={() => setActiveNav(n.id)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  activeNav === n.id
                    ? "bg-[#14131A] text-white"
                    : "text-[#7C7C8A] hover:text-[#14131A]"
                }`}
              >
                {n.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <ThemeWipeButton theme={theme} onToggle={onToggleTheme} />
            <button
              type="button"
              onClick={onOpenLogin}
              className="hidden px-3 py-1.5 text-xs font-bold text-[#7C7C8A] transition hover:text-[#14131A] sm:inline-flex cursor-pointer"
            >
              Login
            </button>
            <Button
              variant="primary"
              size="sm"
              className="rounded-full px-4 py-2"
              onClick={onOpenWorkspace}
            >
              Open Workspace
            </Button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
              className="rounded-xl border border-[#EBEBF2] bg-white p-2 text-[#14131A] md:hidden"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Scroll Progress Hairline */}
        <div className="h-[2.5px] w-full bg-transparent">
          <div
            className="h-full origin-left"
            style={{
              width: "100%",
              transform: `scaleX(${scrollPct / 100})`,
              background: "linear-gradient(90deg, #9FA8F8 0%, #14131A 100%)",
            }}
          />
        </div>

        {mobileMenuOpen && (
          <div className="flex flex-col gap-1.5 border-b border-[#EBEBF2] bg-white px-4 py-3 md:hidden">
            {navLinks.map((n) => (
              <a
                key={n.id}
                href={`#${n.id}`}
                onClick={() => {
                  setActiveNav(n.id);
                  setMobileMenuOpen(false);
                }}
                className="rounded-xl px-3 py-2 text-sm font-semibold text-[#14131A] hover:bg-[#F7F7FB]"
              >
                {n.label}
              </a>
            ))}
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenLogin();
              }}
              className="rounded-xl px-3 py-2 text-left text-sm font-bold text-[#272B7A]"
            >
              Login
            </button>
          </div>
        )}
      </header>

      {/* Fixed Header Spacer */}
      <div className="h-[64px]" aria-hidden="true" />

      {/* Hero Bento Card */}
      <section className="w-full px-4 pt-6 pb-12 sm:px-8 sm:pt-10 lg:px-12">
        <div className="grid items-center gap-10 rounded-[32px] border border-[#EBEBF2] bg-white p-7 obisoft-shadow sm:p-12 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <motion.span
              initial={prefersReduced ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: EASE }}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#E3E5FC] px-3 py-1 text-xs font-bold text-[#272B7A]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Indian CA Practice GST Purchase Inbox</span>
            </motion.span>

            <motion.h1
              initial={prefersReduced ? false : { opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.08, ease: EASE }}
              className="mt-5 text-4xl leading-[1.06] font-extrabold tracking-[-0.035em] text-[#14131A] sm:text-5xl lg:text-[54px]"
            >
              GST Invoicing.
              <br />
              Smarter, Faster, <span className="text-[#4F46E5]">Simpler.</span>
            </motion.h1>

            <motion.p
              initial={prefersReduced ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.16, ease: EASE }}
              className="mt-4 max-w-xl text-base leading-relaxed text-[#7C7C8A] sm:text-lg"
            >
              Automate GST invoice ingestion, validation and review with a smarter workspace built
              for accounting professionals—from OCR extraction to TallyPrime Purchase XML.
            </motion.p>

            <motion.div
              initial={prefersReduced ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.24, ease: EASE }}
              className="mt-7 flex flex-wrap gap-3"
            >
              <Button variant="primary" size="lg" onClick={onOpenWorkspace}>
                <span>Open Workspace</span>
                <ArrowRight className="h-4 w-4" />
              </Button>
              <a
                href="#workflow"
                className="inline-flex items-center rounded-full border border-[#14131A] bg-white px-6 py-3 text-sm font-bold text-[#14131A] transition hover:bg-[#F7F7FB]"
              >
                Explore Sticky Pipeline
              </a>
            </motion.div>

            <div className="mt-7 flex flex-wrap gap-x-5 gap-y-2 border-t border-[#EBEBF2] pt-5 font-mono text-[11px] font-semibold text-[#7C7C8A]">
              {[
                "TallyPrime XML",
                "GSTN Rules",
                "PyMuPDF",
                "Tesseract OCR",
                "OpenAI / Gemini",
                "Excel XLSX",
              ].map((t) => (
                <span key={t} className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#229A5B]" aria-hidden="true" />
                  {t}
                </span>
              ))}
            </div>
          </div>

          {/* Right Stacked Two-Tone Periwinkle-Grid + Obsidian Client GST Card */}
          <motion.div
            initial={prefersReduced ? false : { opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.65, delay: 0.25, ease: EASE }}
            className="flex flex-col items-center lg:col-span-5"
          >
            <div className="w-full max-w-sm">
              <div className="mx-4 h-4 rounded-t-[20px] bg-[#E4E7FF]" />
              <div className="-mt-2 rounded-[24px] border border-[#DFDFEC] shadow-[0_22px_50px_rgba(20,19,26,0.14)]">
                <div className="card-periwinkle-grid flex items-start justify-between rounded-t-[24px] p-5">
                  <div>
                    <div className="text-[11px] font-semibold text-[#484760]">
                      Sample Client GST Card
                    </div>
                    <div className="mt-0.5 text-base font-extrabold text-[#14131A]">
                      Apex Precision Works
                    </div>
                  </div>
                  <BrandLogo variant={theme === "dark" ? "dark" : "light"} compact />
                </div>
                <div className="keep-card-bottom rounded-b-[24px] bg-[#14131A] p-5 text-white">
                  <div className="font-mono text-sm tracking-wider">27AABCA9201M1Z4</div>
                  <div className="mt-3 flex items-center justify-between text-[11px] text-[#A2A1B5]">
                    <span>State 27 · FY 2026-27</span>
                    <div className="flex -space-x-2">
                      <span className="h-6 w-6 rounded-full border-2 border-[#14131A] bg-[#B5EAC9]" />
                      <span className="h-6 w-6 rounded-full border-2 border-[#14131A] bg-[#9FA8F8]" />
                    </div>
                  </div>
                </div>
              </div>
              <p className="mt-3 text-center text-[11px] text-[#7C7C8A]">
                Illustrative client card preview · Full multi-client workspace inside
              </p>
            </div>
          </motion.div>
        </div>
      </section>
    </div>
  );
}
