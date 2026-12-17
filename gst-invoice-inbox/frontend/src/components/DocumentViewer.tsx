import { useEffect, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Maximize2,
  RotateCcw,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

interface DocumentViewerProps {
  fileUrl: string;
  filename: string;
  mimeType: string;
}

export function DocumentViewer({ fileUrl, filename, mimeType }: DocumentViewerProps) {
  const isPdf =
    mimeType.toLowerCase().includes("pdf") || filename.toLowerCase().endsWith(".pdf");

  const [zoom, setZoom] = useState(1.1);
  const [rotation, setRotation] = useState(0);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(1);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setPageNum(1);
    setRotation(0);
    setLoadError(null);
    setPdfDoc(null);
    if (!isPdf) return;

    let cancelled = false;
    const task = pdfjsLib.getDocument({ url: fileUrl, withCredentials: true });
    task.promise
      .then((doc) => {
        if (cancelled) return;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : "Failed to load PDF.");
        }
      });

    return () => {
      cancelled = true;
      task.destroy().catch(() => undefined);
    };
  }, [fileUrl, isPdf]);

  useEffect(() => {
    if (!isPdf || !pdfDoc || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    pdfDoc.getPage(pageNum).then((page) => {
      if (cancelled || !canvasRef.current) return;
      const viewport = page.getViewport({ scale: zoom, rotation });
      const canvas = canvasRef.current;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      renderTask = page.render({ canvasContext: ctx, viewport, canvas });
      renderTask.promise.catch(() => undefined);
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [isPdf, pdfDoc, pageNum, zoom, rotation]);

  const handleFitWidth = async () => {
    const containerWidth = containerRef.current?.clientWidth ?? 600;
    if (isPdf && pdfDoc) {
      const page = await pdfDoc.getPage(pageNum);
      const baseVp = page.getViewport({ scale: 1.0, rotation });
      const fitScale = Math.max(0.4, Math.min(2.5, (containerWidth - 36) / baseVp.width));
      setZoom(Number(fitScale.toFixed(2)));
    } else {
      setZoom(1.0);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-[#EBEBF2] bg-white obisoft-card-shadow">
      {/* Neutral Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EBEBF2] bg-[#F7F7FB] px-3 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.15).toFixed(2))))}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#EBEBF2] bg-white text-[#14131A] hover:bg-[#E3E5FC]/50 cursor-pointer"
            title="Zoom Out"
            aria-label="Zoom Out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="w-11 text-center font-mono text-[11px] font-semibold text-[#14131A] tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3.0, Number((z + 0.15).toFixed(2))))}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#EBEBF2] bg-white text-[#14131A] hover:bg-[#E3E5FC]/50 cursor-pointer"
            title="Zoom In"
            aria-label="Zoom In"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleFitWidth}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#EBEBF2] bg-white px-2 text-[11px] font-semibold text-[#14131A] hover:bg-[#E3E5FC]/50 cursor-pointer"
          >
            <Maximize2 className="h-3 w-3" />
            <span>Fit</span>
          </button>
          <button
            type="button"
            onClick={() => setRotation((r) => (r + 270) % 360)}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#EBEBF2] bg-white px-2 text-[11px] font-semibold text-[#14131A] hover:bg-[#E3E5FC]/50 cursor-pointer"
            title="Rotate 90° CCW"
            aria-label="Rotate 90 degrees counter-clockwise"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#EBEBF2] bg-white px-2 text-[11px] font-semibold text-[#14131A] hover:bg-[#E3E5FC]/50 cursor-pointer"
            title="Rotate 90° CW"
            aria-label="Rotate 90 degrees clockwise"
          >
            <RotateCw className="h-3 w-3" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          {isPdf && numPages > 1 && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={pageNum <= 1}
                onClick={() => setPageNum((p) => Math.max(1, p - 1))}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#EBEBF2] bg-white text-[#14131A] disabled:opacity-40 cursor-pointer"
                aria-label="Previous page"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="px-1 font-mono text-[11px] font-semibold text-[#14131A] tabular-nums">
                {pageNum}/{numPages}
              </span>
              <button
                type="button"
                disabled={pageNum >= numPages}
                onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#EBEBF2] bg-white text-[#14131A] disabled:opacity-40 cursor-pointer"
                aria-label="Next page"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          <a
            href={fileUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#E3E5FC] px-2.5 text-[11px] font-semibold text-[#14131A] hover:bg-[#D5D8FA]"
          >
            <span>Open Raw</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      {/* Obsidian #14131A Document Canvas Viewport */}
      <div
        ref={containerRef}
        className="dark-scroll keep-obsidian flex min-h-[540px] flex-1 items-start justify-center overflow-auto bg-[#14131A] p-4"
      >
        {loadError ? (
          <div className="rounded-xl border border-[#DF5353]/35 bg-[#FDECEC] px-4 py-3 text-xs text-[#9E2626]">
            {loadError}
          </div>
        ) : isPdf ? (
          <canvas ref={canvasRef} className="rounded-lg shadow-xl" />
        ) : (
          <img
            src={fileUrl}
            alt={filename}
            style={{
              transform: `scale(${zoom}) rotate(${rotation}deg)`,
              transformOrigin: "top center",
            }}
            className="max-w-full rounded-lg bg-white shadow-xl transition-transform"
          />
        )}
      </div>
    </div>
  );
}
