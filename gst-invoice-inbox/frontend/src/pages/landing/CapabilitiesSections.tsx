import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Layers, Shield, Zap } from "lucide-react";
import { Button, StatusBadge } from "../../components/ui";

interface CapabilitiesSectionsProps {
  onOpenWorkspace: () => void;
}

const WORKFLOW_STEPS = [
  {
    num: "01",
    title: "Batch PDF & Scan Ingestion",
    desc: "Drop mixed PDFs, scans, and TIFFs. SHA-256 deduplication guards every client FY while async jobs queue seamlessly for extraction.",
    chips: ["SHA-256 Dedup", "Multi-File Drop", "FY Isolation"],
    terminal: "SHA-256 hash verified · queued for extraction",
  },
  {
    num: "02",
    title: "PyMuPDF + OCR & AI Structuring",
    desc: "Native PDF text is extracted directly via PyMuPDF; low-contrast scans automatically fall back to OpenCV pre-processing and Tesseract OCR.",
    chips: ["PyMuPDF Native", "Tesseract OCR", "Line-Item Parsing"],
    terminal: "PyMuPDF native text + Tesseract OCR active",
  },
  {
    num: "03",
    title: "Deterministic Indian GST Validation",
    desc: "Every rupee is computed in integer paise. Checks Mod-36 GSTIN format, state code (01–38), intra vs inter-state POS tax split, and duplicate bills.",
    chips: ["Integer Paise", "POS Split Rules", "HSN/SAC Check"],
    terminal: "POS 27=27 · CGST+SGST paise-exact match",
  },
  {
    num: "04",
    title: "TallyPrime XML & Excel Exports",
    desc: "Approve cleanly in the side-by-side Review Queue and export ready-to-import TallyPrime Purchase XML, Masters XML, and XLSX/CSV registers.",
    chips: ["TallyPrime XML", "Masters XML", "Audit Trail"],
    terminal: '<VOUCHER VCHTYPE="Purchase"> READY',
  },
] as const;

const DECK_CARDS = [
  {
    num: "01",
    title: "Strict Multi-Client & FY Isolation",
    bg: "bg-white border border-[#EBEBF2]",
    badge: "bg-[#F7F7FB] text-[#14131A]",
    desc: "Each CA client maintains isolated invoice queues, ITC dashboards, financial years, and export batches—with optional firm-wide aggregation on the Dashboard.",
  },
  {
    num: "02",
    title: "Sticky Side-by-Side Review Studio",
    bg: "bg-[#E3E5FC] border border-[#CFD4FA]",
    badge: "bg-white/85 text-[#14131A]",
    desc: "Queue rail, PDF.js DocumentViewer with zoom/rotate/fit controls, and the Save/Approve action bar stay anchored while you edit header fields and line items.",
  },
  {
    num: "03",
    title: "Immutable Audit Diff Stream",
    bg: "bg-[#B5EAC9] border border-[#92DEAE]",
    badge: "bg-white/85 text-[#0F3D21]",
    desc: "Every upload, validation run, field-level edit, approval, rejection, and export is captured permanently with monospace old_value → new_value diffs.",
  },
  {
    num: "04",
    title: "Self-Hosted Privacy & Zero Lock-In",
    bg: "keep-card-bottom bg-[#14131A] text-white border border-[#252431]",
    badge: "bg-white/10 text-[#B5EAC9]",
    desc: "FastAPI + SQLite WAL architecture keeps sensitive client purchase invoices in-house with role-based staff accounts and zero per-invoice subscription fees.",
  },
] as const;

const formatINR = (val: number) =>
  `₹${val.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function CapabilitiesSections({ onOpenWorkspace }: CapabilitiesSectionsProps) {
  // Sticky Section #1 (#workflow) state
  const [activeStep, setActiveStep] = useState(0);
  const stepRefs = useRef<Array<HTMLDivElement | null>>([]);

  // Sticky Section #2 (#validation) interactive sandbox state + scroll sync
  const [simSupply, setSimSupply] = useState<"intra" | "inter">("intra");
  const [simFault, setSimFault] = useState<"valid" | "tax" | "gstin">("valid");
  const [activeRuleIdx, setActiveRuleIdx] = useState(0);
  const ruleRefs = useRef<Array<HTMLDivElement | null>>([]);

  // Sticky Section #3 (#architecture) card-deck scroll progress
  const deckRef = useRef<HTMLElement | null>(null);
  const [deckProgress, setDeckProgress] = useState(0);
  const [isDesktopMd, setIsDesktopMd] = useState(true);

  useEffect(() => {
    const obs = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            const idx = Number(e.target.getAttribute("data-step-idx"));
            if (!Number.isNaN(idx)) setActiveStep(idx);
          }
        });
      },
      { rootMargin: "-30% 0px -48% 0px" }
    );
    stepRefs.current.forEach((el) => {
      if (el) obs.observe(el);
    });

    const ruleObs = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            const idx = Number(e.target.getAttribute("data-rule-idx"));
            if (!Number.isNaN(idx)) setActiveRuleIdx(idx);
          }
        });
      },
      { rootMargin: "-30% 0px -48% 0px" }
    );
    ruleRefs.current.forEach((el) => {
      if (el) ruleObs.observe(el);
    });

    return () => {
      obs.disconnect();
      ruleObs.disconnect();
    };
  }, []);

  useEffect(() => {
    const check = () => setIsDesktopMd(window.innerWidth >= 768);
    check();
    window.addEventListener("resize", check);

    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        if (deckRef.current) {
          const rect = deckRef.current.getBoundingClientRect();
          const progress = Math.min(
            1,
            Math.max(0, (window.innerHeight - rect.top) / (rect.height + window.innerHeight * 0.35))
          );
          setDeckProgress(progress);
        }
        ticking = false;
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();

    return () => {
      window.removeEventListener("resize", check);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  const sim = useMemo(() => {
    const taxable = 100000;
    const isIntra = simSupply === "intra";
    const isTaxFault = simFault === "tax";
    const isGstinFault = simFault === "gstin";
    const cgst = isIntra ? (isTaxFault ? 0 : 9000) : isTaxFault ? 9000 : 0;
    const sgst = isIntra ? (isTaxFault ? 0 : 9000) : isTaxFault ? 9000 : 0;
    const igst = isIntra ? (isTaxFault ? 18000 : 0) : isTaxFault ? 0 : 18000;
    const gstin = isGstinFault
      ? "27AABCK1234F9"
      : isIntra
        ? "27AABCK1234F1Z5"
        : "24AAACP5678L1Z9";

    const rules = [
      {
        id: "R01",
        title: "GSTIN 15-Char Mod-36 Format",
        status: isGstinFault ? "FAIL" : "PASS",
        note: isGstinFault ? "Truncated GSTIN (13 chars)." : `${gstin} verified.`,
        desc: "Validates PAN-embedded 15-character structure and the official GSTN Luhn-mod-36 checksum character before accepting supplier details.",
        zone: "gstin",
      },
      {
        id: "R02",
        title: "Valid Indian State Code (01–38)",
        status: "PASS",
        note: isIntra ? "27 — Maharashtra" : "24 — Gujarat → 27 POS",
        desc: "Verifies the 2-digit state prefix against active GST jurisdictions and rejects discontinued state codes (25 Daman & Diu, 28 undivided AP).",
        zone: "gstin",
      },
      {
        id: "R03",
        title: "POS vs CGST/SGST/IGST Split",
        status: isTaxFault ? "FAIL" : "PASS",
        note: isTaxFault
          ? "Wrong tax head for POS."
          : isIntra
            ? "CGST+SGST matched."
            : "IGST matched.",
        desc: "Compares Supplier State Code with Place of Supply (POS): intra-state requires equal CGST + SGST; inter-state requires IGST.",
        zone: "tax",
      },
      {
        id: "R04",
        title: "Paise-Exact Line-Item Sum",
        status: "PASS",
        note: "Variance: ₹0.00 (0 paise)",
        desc: "Sums line-item taxable values, taxes, cess, and round-off in exact integer paise to prevent floating-point drift against grand total.",
        zone: "total",
      },
      {
        id: "R05",
        title: "HSN/SAC Code Presence",
        status: "PASS",
        note: "HSN 8537 verified.",
        desc: "Flags missing or malformed 4–8 digit HSN/SAC codes on extracted line items prior to GSTR-2B / TallyPrime purchase export.",
        zone: "total",
      },
      {
        id: "R06",
        title: "Duplicate Invoice Guard",
        status: isTaxFault ? "WARN" : "PASS",
        note: isTaxFault ? "Review before approval." : "Unique inside FY.",
        desc: "Normalizes invoice numbers (stripping slashes/leading zeros) to block duplicate claims per Supplier GSTIN within the client's Financial Year.",
        zone: "total",
      },
    ];

    return {
      taxable,
      cgst,
      sgst,
      igst,
      grand: taxable + cgst + sgst + igst,
      gstin,
      overall: isTaxFault || isGstinFault ? "NEEDS_REVIEW" : "READY_TO_APPROVE",
      rules,
    };
  }, [simSupply, simFault]);

  const currentStage = WORKFLOW_STEPS[activeStep] ?? WORKFLOW_STEPS[0];

  return (
    <div>
      {/* STICKY SECTION #1 (#workflow) — LEFT STICKY MORPHING SHOWCASE */}
      <section id="workflow" className="w-full scroll-mt-20 px-4 py-16 sm:px-8 lg:px-12">
        <div className="mb-10 max-w-2xl">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#EBEBF2] bg-white px-3 py-1 text-xs font-bold text-[#272B7A]">
            <Layers className="h-3.5 w-3.5" />
            <span>Sticky Workflow Story</span>
          </span>
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[#14131A] sm:text-4xl">
            Scroll through all 4 pipeline stages.
          </h2>
        </div>

        <div className="items-start lg:grid lg:grid-cols-12 lg:gap-10">
          <div className="mb-8 self-start lg:sticky lg:top-24 lg:col-span-5 lg:mb-0">
            <div className="rounded-[28px] border border-[#EBEBF2] bg-white p-6 shadow-[0_18px_45px_rgba(20,19,26,0.06)]">
              <div className="mb-4 flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-[#14131A]">
                  0{activeStep + 1} / 04
                </span>
                <div className="flex gap-1.5">
                  {WORKFLOW_STEPS.map((st, idx) => (
                    <button
                      key={st.num}
                      type="button"
                      aria-label={`Jump to stage ${st.num}`}
                      onClick={() =>
                        stepRefs.current[idx]?.scrollIntoView({
                          behavior: "smooth",
                          block: "center",
                        })
                      }
                      className={`h-2 rounded-full transition-all cursor-pointer ${
                        activeStep === idx ? "w-7 bg-[#14131A]" : "w-2 bg-[#E3E5FC]"
                      }`}
                    />
                  ))}
                </div>
              </div>

              <div className="flex min-h-[240px] flex-col justify-center rounded-2xl border border-[#EBEBF2] bg-[#F7F7FB] p-5">
                <div className="mb-1 font-mono text-xs font-bold text-[#4F46E5]">
                  STAGE {currentStage.num}
                </div>
                <div className="text-lg font-extrabold text-[#14131A]">{currentStage.title}</div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {currentStage.chips.map((c) => (
                    <span
                      key={c}
                      className="rounded-full bg-[#E3E5FC] px-2.5 py-1 text-[11px] font-bold text-[#272B7A]"
                    >
                      {c}
                    </span>
                  ))}
                </div>
                <div className="keep-code mt-5 rounded-xl bg-[#14131A] p-3 font-mono text-[11px] text-[#B5EAC9]">
                  {currentStage.terminal}
                </div>
              </div>

              <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-[#EBEBF2]">
                <div
                  className="h-full bg-[#14131A] transition-all duration-500"
                  style={{ width: `${((activeStep + 1) / 4) * 100}%` }}
                />
              </div>
            </div>
          </div>

          <div className="space-y-8 lg:col-span-7 lg:space-y-16">
            {WORKFLOW_STEPS.map((st, idx) => (
              <div
                key={st.num}
                ref={(el) => {
                  stepRefs.current[idx] = el;
                }}
                data-step-idx={idx}
                onClick={() => setActiveStep(idx)}
                className={`min-h-[26vh] cursor-pointer rounded-[26px] border p-7 transition-all ${
                  activeStep === idx
                    ? "border-[#14131A] bg-white shadow-lg"
                    : "border-[#EBEBF2] bg-white/75 opacity-65 hover:opacity-90"
                }`}
              >
                <span className="font-mono text-xs font-bold text-[#4F46E5]">
                  CHAPTER {st.num}
                </span>
                <h3 className="mt-1.5 text-2xl font-extrabold text-[#14131A]">{st.title}</h3>
                <p className="mt-2.5 text-sm leading-relaxed text-[#7C7C8A]">{st.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* STICKY SECTION #2 (#validation) — RIGHT STICKY INTERACTIVE SANDBOX */}
      <section id="validation" className="w-full scroll-mt-20 px-4 py-16 sm:px-8 lg:px-12">
        <div className="mb-10 max-w-2xl">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#B5EAC9] px-3 py-1 text-xs font-bold text-[#0F3D21]">
            <Zap className="h-3.5 w-3.5" />
            <span>Interactive Sticky Sandbox</span>
          </span>
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[#14131A] sm:text-4xl">
            Live GST Rule Engine
          </h2>
        </div>

        <div className="items-start lg:grid lg:grid-cols-12 lg:gap-10">
          <div className="order-2 mt-6 space-y-5 lg:order-1 lg:col-span-7 lg:mt-0 lg:space-y-8">
            {sim.rules.map((r, idx) => {
              const isFocused = activeRuleIdx === idx;
              return (
                <div
                  key={r.id}
                  ref={(el) => {
                    ruleRefs.current[idx] = el;
                  }}
                  data-rule-idx={idx}
                  onClick={() => setActiveRuleIdx(idx)}
                  className={`min-h-[20vh] cursor-pointer rounded-[24px] border p-6 transition-all duration-300 ${
                    r.status === "FAIL"
                      ? isFocused
                        ? "border-[#DF5353] bg-[#FDECEC] shadow-lg"
                        : "border-[#DF5353]/40 bg-[#FDECEC]/85 opacity-80"
                      : r.status === "WARN"
                        ? isFocused
                          ? "border-[#E8AD45] bg-[#FEF6E6] shadow-lg"
                          : "border-[#E8AD45]/40 bg-[#FEF6E6]/85 opacity-80"
                        : isFocused
                          ? "border-[#14131A] bg-white shadow-lg"
                          : "border-[#EBEBF2] bg-white/75 opacity-70 hover:opacity-95"
                  }`}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-[#F7F7FB] px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#4F46E5]">
                          {r.id}
                        </span>
                        <span className="text-base font-extrabold text-[#14131A]">{r.title}</span>
                      </div>
                      <div className="mt-2 font-mono text-xs font-semibold text-[#14131A]">
                        {r.note}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-3 py-1 font-mono text-[11px] font-bold ${
                        r.status === "FAIL"
                          ? "bg-[#DF5353] text-white"
                          : r.status === "WARN"
                            ? "bg-[#B45309] text-white"
                            : "bg-[#B5EAC9]/65 text-[#0F3D21]"
                      }`}
                    >
                      {r.status}
                    </span>
                  </div>
                  <p className="mt-3 text-xs leading-relaxed text-[#7C7C8A]">{r.desc}</p>
                </div>
              );
            })}
          </div>

          <div className="order-1 self-start lg:sticky lg:top-24 lg:order-2 lg:col-span-5">
            <div className="rounded-[26px] border border-[#EBEBF2] shadow-xl">
              <div className="card-periwinkle-grid space-y-3 rounded-t-[26px] p-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-bold text-[#272B7A]">
                    RULE 0{activeRuleIdx + 1} / 06 · {sim.rules[activeRuleIdx]?.id}
                  </span>
                  <div className="flex items-center gap-1">
                    {sim.rules.map((r, idx) => (
                      <button
                        key={r.id}
                        type="button"
                        aria-label={`Jump to ${r.id}`}
                        onClick={() =>
                          ruleRefs.current[idx]?.scrollIntoView({
                            behavior: "smooth",
                            block: "center",
                          })
                        }
                        className={`h-1.5 rounded-full transition-all cursor-pointer ${
                          activeRuleIdx === idx ? "w-5 bg-[#14131A]" : "w-1.5 bg-white/80"
                        }`}
                      />
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold uppercase text-[#272B7A]">
                    Rule Controls (Illustrative)
                  </span>
                  <StatusBadge status={sim.overall} />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSimSupply("intra")}
                    className={`rounded-xl py-2 text-[11px] font-bold transition cursor-pointer ${
                      simSupply === "intra"
                        ? "bg-[#14131A] text-white"
                        : "bg-white/85 text-[#14131A]"
                    }`}
                  >
                    Intra-State (27→27)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSimSupply("inter")}
                    className={`rounded-xl py-2 text-[11px] font-bold transition cursor-pointer ${
                      simSupply === "inter"
                        ? "bg-[#14131A] text-white"
                        : "bg-white/85 text-[#14131A]"
                    }`}
                  >
                    Inter-State (24→27)
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ["valid", "Valid"],
                      ["tax", "Tax Mismatch"],
                      ["gstin", "Corrupt GSTIN"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSimFault(id)}
                      className={`rounded-xl py-2 text-[11px] font-bold transition cursor-pointer ${
                        simFault === id
                          ? "bg-[#14131A] text-white"
                          : "bg-white/85 text-[#14131A]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="keep-card-bottom space-y-1.5 rounded-b-[26px] bg-[#14131A] p-5 font-mono text-xs text-white">
                <div
                  className={`flex justify-between rounded-lg px-2 py-1 transition-colors ${
                    sim.rules[activeRuleIdx]?.zone === "gstin" ? "bg-white/15 text-[#E3E5FC]" : ""
                  }`}
                >
                  <span className="text-[#A2A1B5]">GSTIN</span>
                  <span>{sim.gstin}</span>
                </div>
                <div
                  className={`flex justify-between rounded-lg px-2 py-1 transition-colors ${
                    sim.rules[activeRuleIdx]?.zone === "tax" ? "bg-white/15 text-[#E3E5FC]" : ""
                  }`}
                >
                  <span className="text-[#A2A1B5]">CGST / SGST</span>
                  <span>
                    {formatINR(sim.cgst)} + {formatINR(sim.sgst)}
                  </span>
                </div>
                <div
                  className={`flex justify-between rounded-lg px-2 py-1 transition-colors ${
                    sim.rules[activeRuleIdx]?.zone === "tax" ? "bg-white/15 text-[#E3E5FC]" : ""
                  }`}
                >
                  <span className="text-[#A2A1B5]">IGST</span>
                  <span>{formatINR(sim.igst)}</span>
                </div>
                <div
                  className={`flex justify-between rounded-lg border-t border-white/10 px-2 pt-2.5 pb-1 text-sm font-bold transition-colors ${
                    sim.rules[activeRuleIdx]?.zone === "total"
                      ? "bg-white/10 text-[#B5EAC9]"
                      : "text-[#B5EAC9]"
                  }`}
                >
                  <span>Grand Total</span>
                  <span>{formatINR(sim.grand)}</span>
                </div>
                <div className="pt-2">
                  <div className="h-1 overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full bg-[#B5EAC9] transition-all duration-300"
                      style={{ width: `${((activeRuleIdx + 1) / sim.rules.length) * 100}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* STICKY SECTION #3 (#architecture) — STAGGERED STICKY CARD-DECK */}
      <section
        id="architecture"
        ref={deckRef}
        className="w-full scroll-mt-20 px-4 py-16 sm:px-8 lg:px-12"
      >
        <div className="mb-10 text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#EBEBF2] bg-white px-3 py-1 text-xs font-bold text-[#14131A]">
            <Shield className="h-3.5 w-3.5" />
            <span>Sticky Layered Deck</span>
          </span>
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[#14131A]">
            Built for Indian CA Firms
          </h2>
        </div>

        <div className="space-y-6 pb-8">
          {DECK_CARDS.map((c, idx) => (
            <div
              key={c.num}
              style={
                isDesktopMd
                  ? {
                      position: "sticky",
                      top: `${80 + idx * 32}px`,
                      transform: `scale(${Math.max(0.93, 1 - (3 - idx) * 0.015 * deckProgress)})`,
                      transformOrigin: "top center",
                    }
                  : undefined
              }
              className={`rounded-[28px] p-8 shadow-lg transition-transform duration-150 ${c.bg}`}
            >
              <span className={`rounded-full px-3 py-1 font-mono text-xs font-bold ${c.badge}`}>
                PILLAR {c.num}
              </span>
              <h3 className="mt-3 text-2xl font-extrabold">{c.title}</h3>
              <p className="mt-2 max-w-2xl text-sm opacity-85">{c.desc}</p>
            </div>
          ))}
        </div>

        <div className="mt-4 flex justify-center">
          <Button variant="primary" size="lg" onClick={onOpenWorkspace}>
            <span>Launch CA Workspace</span>
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </section>
    </div>
  );
}
