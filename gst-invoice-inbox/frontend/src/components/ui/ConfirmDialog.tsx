import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Button } from "./Button";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "primary" | "mint" | "danger";
  inputLabel?: string;
  inputPlaceholder?: string;
  onConfirm: (inputValue?: string) => void;
  onCancel: () => void;
}

/**
 * Accessible dialog replacing native window.confirm/prompt for smooth in-app flows.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "primary",
  inputLabel,
  inputPlaceholder,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [inputValue, setInputValue] = useState("");

  useEffect(() => {
    if (!open) return;
    setInputValue("");
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#14131A]/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-[#EBEBF2] bg-white p-6 obisoft-shadow"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="confirm-dialog-title" className="text-base font-bold text-[#14131A]">
              {title}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-[#7C7C8A]">{description}</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="rounded-lg p-1 text-[#7C7C8A] hover:bg-[#F7F7FB] hover:text-[#14131A]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {inputLabel && (
          <label className="mt-4 block text-xs font-medium text-[#14131A]">
            {inputLabel}
            <input
              type="text"
              autoFocus
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder={inputPlaceholder}
              className="mt-1.5 w-full rounded-xl border border-[#EBEBF2] bg-[#F7F7FB] px-3 py-2 text-xs text-[#14131A] focus:border-[#14131A] focus:bg-white focus:outline-none"
            />
          </label>
        )}

        <div className="mt-6 flex items-center justify-end gap-2.5">
          <Button variant="secondary" size="sm" onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button
            variant={tone === "danger" ? "danger" : tone === "mint" ? "mint" : "primary"}
            size="sm"
            onClick={() => onConfirm(inputLabel ? inputValue : undefined)}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
