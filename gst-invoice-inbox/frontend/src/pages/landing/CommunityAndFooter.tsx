import { useState } from "react";
import { ChevronDown, X } from "lucide-react";
import { Button } from "../../components/ui";

interface CommunityAndFooterProps {
  onOpenLogin: () => void;
  onOpenWorkspace: () => void;
}

type FaqCategory = "All" | "GST Rules" | "Exports" | "Security";

interface FaqItem {
  num: string;
  cat: Exclude<FaqCategory, "All">;
  q: string;
  a: string;
}

const FAQS: FaqItem[] = [
  {
    num: "001",
    cat: "GST Rules",
    q: "How are intra-state vs inter-state GST splits checked?",
    a: "The deterministic validator compares the supplier state code against the Place of Supply (POS). Intra-state bills require equal CGST + SGST; inter-state bills require IGST.",
  },
  {
    num: "002",
    cat: "Exports",
    q: "Which TallyPrime and register files can I download?",
    a: "TallyPrime Purchase Voucher XML, Tally Sundry Creditor Masters XML, Ledger CSV, and Monthly Purchase Register (.xlsx and .csv) — generated strictly from APPROVED invoices.",
  },
  {
    num: "003",
    cat: "Security",
    q: "How do roles work across uploader, reviewer, and admin?",
    a: "Uploader sees 2 tabs (Dashboard, Inbox & Upload) with read-only invoice inspection. Reviewer and Admin see all 5 tabs including Review Queue, Exports, and Audit Log.",
  },
  {
    num: "004",
    cat: "GST Rules",
    q: "Why does line-item auto-sum use integer paise arithmetic?",
    a: "Converting rupee amounts to integer paise eliminates floating-point rounding drift across line items, CGST/SGST/IGST splits, round-off, and grand total reconciliation.",
  },
  {
    num: "005",
    cat: "Exports",
    q: "Can I preview and edit extracted PDFs before exporting?",
    a: "Yes. Reviewers view the original PDF or scan via the embedded PDF.js DocumentViewer right beside editable header fields and line items, and clicking any validation error focuses that field.",
  },
  {
    num: "006",
    cat: "Security",
    q: "Can I manage multiple CA clients and financial years?",
    a: "Yes. All invoices, queues, exports, and audit trails are isolated per Client and Financial Year, with optional firm-wide aggregation on the Dashboard for reviewers and admins.",
  },
];

export function CommunityAndFooter({ onOpenLogin, onOpenWorkspace }: CommunityAndFooterProps) {
  const [faqCat, setFaqCat] = useState<FaqCategory>("All");
  const [openFaq, setOpenFaq] = useState<number>(0);
  const [legalModal, setLegalModal] = useState<"privacy" | "terms" | null>(null);

  const visibleFaqs = faqCat === "All" ? FAQS : FAQS.filter((f) => f.cat === faqCat);

  return (
    <div>
      {/* STICKY FAQ ANCHOR (#faq) */}
      <section
        id="faq"
        className="w-full scroll-mt-20 items-start px-4 py-16 sm:px-8 lg:grid lg:grid-cols-12 lg:gap-10 lg:px-12"
      >
        <div className="mb-6 self-start lg:sticky lg:top-24 lg:col-span-4 lg:mb-0">
          <h2 className="text-3xl font-extrabold tracking-tight text-[#14131A]">FAQ</h2>
          <p className="mt-2 text-sm text-[#7C7C8A]">
            Filter common questions about GST validation, Tally exports, and RBAC.
          </p>
          <div className="mt-4 flex flex-wrap gap-1.5" role="tablist" aria-label="FAQ categories">
            {(["All", "GST Rules", "Exports", "Security"] as const).map((c) => (
              <button
                key={c}
                type="button"
                role="tab"
                aria-selected={faqCat === c}
                onClick={() => {
                  setFaqCat(c);
                  setOpenFaq(0);
                }}
                className={`rounded-full px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                  faqCat === c
                    ? "bg-[#14131A] text-white"
                    : "border border-[#EBEBF2] bg-white text-[#7C7C8A] hover:text-[#14131A]"
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2.5 lg:col-span-8">
          {visibleFaqs.map((f, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div
                key={f.num}
                className={`rounded-2xl border transition-colors ${
                  isOpen
                    ? "border-[#14131A] bg-white shadow-sm"
                    : "border-[#EBEBF2] bg-white/80 hover:bg-white"
                }`}
              >
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaq(isOpen ? -1 : idx)}
                  className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-xs font-bold text-[#4F46E5]">({f.num})</span>
                    <span className="text-sm font-bold text-[#14131A]">{f.q}</span>
                  </div>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-[#7C7C8A] transition-transform ${
                      isOpen ? "rotate-180 text-[#14131A]" : ""
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="px-5 pb-4 pl-14 text-sm leading-relaxed text-[#7C7C8A]">
                    {f.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* FOOTER (NO PRICING / SUBSCRIPTION LINKS) */}
      <footer className="w-full px-4 pt-4 pb-12 sm:px-8 lg:px-12">
        <div className="mt-4 grid gap-6 border-t border-[#DFDFEC] pt-8 text-xs text-[#7C7C8A] sm:grid-cols-3">
          <div>
            <div className="mb-2 font-bold text-[#14131A]">Platform</div>
            <div className="space-y-1.5">
              <a href="#home" className="block hover:text-[#14131A]">
                Home
              </a>
              <a href="#workflow" className="block hover:text-[#14131A]">
                Workflow
              </a>
              <a href="#validation" className="block hover:text-[#14131A]">
                Validation
              </a>
            </div>
          </div>
          <div>
            <div className="mb-2 font-bold text-[#14131A]">Practice</div>
            <div className="space-y-1.5">
              <a href="#architecture" className="block hover:text-[#14131A]">
                Architecture
              </a>
              <a href="#faq" className="block hover:text-[#14131A]">
                FAQ
              </a>
              <button
                type="button"
                onClick={onOpenLogin}
                className="block hover:text-[#14131A] cursor-pointer"
              >
                Workspace Login
              </button>
              <button
                type="button"
                onClick={onOpenWorkspace}
                className="block hover:text-[#14131A] cursor-pointer"
              >
                Open Workspace
              </button>
            </div>
          </div>
          <div>
            <div className="mb-2 font-bold text-[#14131A]">Self-Hosted</div>
            <p className="leading-relaxed">
              No subscription billing or public self-signup. Staff access is provisioned by your
              firm administrator.
            </p>
            <div className="mt-2.5 flex gap-3 font-semibold text-[#14131A]">
              <button
                type="button"
                onClick={() => setLegalModal("privacy")}
                className="hover:underline cursor-pointer"
              >
                Privacy Policy
              </button>
              <button
                type="button"
                onClick={() => setLegalModal("terms")}
                className="hover:underline cursor-pointer"
              >
                Terms
              </button>
            </div>
          </div>
        </div>

        <div
          className="pointer-events-none mt-6 select-none text-center text-[13vw] leading-none font-extrabold tracking-[-0.05em] text-[#14131A]/[0.05] sm:text-[96px]"
          aria-hidden="true"
        >
          GST Inbox
        </div>
      </footer>

      {legalModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#14131A]/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={() => setLegalModal(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-[#EBEBF2] bg-white p-6 obisoft-shadow"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#14131A]">
                {legalModal === "privacy"
                  ? "Privacy & Local Storage Policy"
                  : "Terms & GST Usage Notice"}
              </h3>
              <button
                type="button"
                onClick={() => setLegalModal(null)}
                aria-label="Close"
                className="rounded-lg p-1 text-[#7C7C8A] hover:bg-[#F7F7FB] hover:text-[#14131A]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-[#7C7C8A]">
              {legalModal === "privacy"
                ? "GST Invoice Inbox runs as a self-hosted practice workspace using local SQLite WAL storage and local document storage per client. Authentication uses HttpOnly session cookies, and all invoice edits are recorded in the client audit trail."
                : "Deterministic GST checks assist Chartered Accountants and staff in verifying supplier GSTINs, state codes, tax splits, and arithmetic prior to approval. Final GSTR-2B reconciliation and statutory filing remain the responsibility of the reviewing professional."}
            </p>
            <div className="mt-5 flex justify-end">
              <Button variant="primary" size="sm" onClick={() => setLegalModal(null)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
