import { useRef, useState } from "react";
import { Loader2, Sparkles, Upload, X } from "lucide-react";
import { InvoiceSummary, uploadInvoiceFiles } from "../api";

interface UploadFormProps {
  clientId: number | null;
  fyId: number | null;
  clientLabel?: string;
  fyLabel?: string;
  onUploaded: (invoices: InvoiceSummary[]) => void;
}

const ALLOWED_EXTS = [".pdf", ".jpg", ".jpeg", ".png", ".tiff", ".tif"];

export function UploadForm({
  clientId,
  fyId,
  clientLabel,
  fyLabel,
  onUploaded,
}: UploadFormProps) {
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleFilesPick = (fileList: FileList | null) => {
    setError(null);
    if (!fileList || fileList.length === 0) {
      setSelectedFiles([]);
      return;
    }
    const valid: File[] = [];
    const rejected: string[] = [];
    for (const file of Array.from(fileList)) {
      const lower = file.name.toLowerCase();
      if (ALLOWED_EXTS.some((ext) => lower.endsWith(ext))) {
        valid.push(file);
      } else {
        rejected.push(file.name);
      }
    }
    if (rejected.length > 0) {
      setError(`Unsupported file(s): ${rejected.join(", ")}. Allowed: PDF, JPG, PNG, TIFF.`);
    }
    setSelectedFiles(valid);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientId || !fyId || selectedFiles.length === 0 || loading) return;

    setLoading(true);
    setError(null);
    try {
      const queued = await uploadInvoiceFiles(clientId, fyId, selectedFiles);
      setSelectedFiles([]);
      if (inputRef.current) {
        inputRef.current.value = "";
      }
      onUploaded(queued);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-2.5">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          handleFilesPick(e.dataTransfer.files);
        }}
        className={`flex flex-col justify-between gap-4 rounded-[24px] border-2 border-dashed p-5 transition-all sm:flex-row sm:items-center sm:p-6 ${
          dragActive
            ? "border-[#5F66F2] bg-[#DCE0FF]/40"
            : "border-[#DFDFEC] bg-[#F7F7FC] hover:border-[#5F66F2]/50"
        }`}
      >
        <div
          onClick={() => inputRef.current?.click()}
          className="flex cursor-pointer items-center gap-4 min-w-0"
        >
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-[#EAEAF4] bg-white">
            <Upload className="h-5 w-5 text-[#5F66F2]" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-extrabold text-[#14131A]">
              {selectedFiles.length > 0
                ? `${selectedFiles.length} file${selectedFiles.length > 1 ? "s" : ""} staged: ${selectedFiles
                    .map((f) => f.name)
                    .join(", ")}`
                : "Drop GST purchase invoice PDF or scan"}
            </div>
            <div className="mt-0.5 text-xs text-[#6C6C82]">
              Accepts <code className="font-mono">.pdf</code>, <code className="font-mono">.jpg</code>,{" "}
              <code className="font-mono">.png</code>, <code className="font-mono">.tiff</code>
              {clientLabel ? (
                <>
                  {" "}
                  • Routed to <strong className="text-[#14131A]">{clientLabel}</strong>
                  {fyLabel ? ` (${fyLabel})` : ""}
                </>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".pdf,.jpg,.jpeg,.png,.tiff,.tif,application/pdf,image/*"
            className="hidden"
            onChange={(e) => handleFilesPick(e.target.files)}
          />
          {selectedFiles.length > 0 && !loading && (
            <button
              type="button"
              onClick={() => {
                setSelectedFiles([]);
                setError(null);
                if (inputRef.current) inputRef.current.value = "";
              }}
              className="inline-flex items-center gap-1 rounded-full border border-[#EAEAF4] bg-white px-3.5 py-2.5 text-xs font-bold text-[#6C6C82] hover:text-[#14131A] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
              <span>Clear</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="rounded-full border border-[#DFDFEC] bg-white px-4 py-2.5 text-xs font-bold text-[#14131A] hover:bg-[#F7F7FC] cursor-pointer"
          >
            Choose File
          </button>
          <button
            type="submit"
            disabled={!clientId || !fyId || selectedFiles.length === 0 || loading}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#14131A] px-5 py-2.5 text-xs font-bold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {loading
                ? "Queueing..."
                : `Upload & Queue${selectedFiles.length > 1 ? ` (${selectedFiles.length})` : ""}`}
            </span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-[#DC4C4C]/30 bg-[#FEE2E2] px-4 py-2.5 text-xs font-semibold text-[#C93737]"
        >
          <strong>Upload Error:</strong> {error}
        </div>
      )}
    </form>
  );
}
