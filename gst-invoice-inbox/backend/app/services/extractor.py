from __future__ import annotations

import os
import shutil
from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

import cv2
import numpy as np
import pymupdf
import pytesseract
from PIL import Image, ImageOps

from app.config import Settings

ALLOWED_EXTENSIONS = {".pdf", ".jpg", ".jpeg", ".png", ".tiff", ".tif"}
DIGITAL_TEXT_MIN_CHARS = 80
OCR_CONFIG = "--oem 3 --psm 6"


class ExtractionError(Exception):
    """Base error for document text / OCR extraction failures."""


class OCRExtractionError(ExtractionError):
    """Raised when Tesseract OCR fails or is not installed."""


@dataclass(frozen=True)
class ExtractionResult:
    raw_text: str
    extraction_method: str  # "pdf_text" | "ocr_tesseract"
    ocr_confidence: Decimal


def _configure_tesseract(settings: Settings) -> None:
    candidates = [
        settings.TESSERACT_CMD.strip(),
        os.environ.get("TESSERACT_CMD", "").strip(),
        shutil.which("tesseract") or "",
        r"C:\Program Files\Tesseract-OCR\tesseract.exe",
        r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe",
    ]
    for path in candidates:
        if path and Path(path).is_file():
            pytesseract.pytesseract.tesseract_cmd = path
            return
    raise OCRExtractionError(
        "Tesseract OCR executable not found. Install Tesseract OCR or set TESSERACT_CMD in .env."
    )


def _estimate_skew_angle(gray: np.ndarray) -> float:
    """Estimate small skew angle in degrees within [-12, +12], guarding against 90-degree flips."""
    edges = cv2.Canny(gray, 50, 150, apertureSize=3)
    min_len = max(50, gray.shape[1] // 10)
    lines = cv2.HoughLinesP(edges, 1, np.pi / 180, threshold=80, minLineLength=min_len, maxLineGap=12)

    angles: list[float] = []
    if lines is not None:
        for line in lines[:, 0]:
            x1, y1, x2, y2 = line
            if x2 == x1:
                continue
            angle = float(np.degrees(np.arctan2(y2 - y1, x2 - x1)))
            if -12.0 <= angle <= 12.0:
                angles.append(angle)

    if len(angles) >= 3:
        return float(np.median(angles))

    # Fallback via minAreaRect on inverted Otsu text mask
    _, binary_inv = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    coords = np.column_stack(np.where(binary_inv > 0))
    if len(coords) < 50:
        return 0.0
    rect_angle = float(cv2.minAreaRect(coords[:, ::-1].astype(np.float32))[-1])
    if rect_angle < -45.0:
        rect_angle += 90.0
    elif rect_angle > 45.0:
        rect_angle -= 90.0
    if 0.2 <= abs(rect_angle) <= 12.0:
        return rect_angle
    return 0.0


def preprocess_image_for_ocr(image_bgr: np.ndarray) -> np.ndarray:
    """Grayscale, upscale (<1600px), deskew (guarded), denoise, and adaptive binarize."""
    if image_bgr.ndim == 2:
        gray = image_bgr
    elif image_bgr.shape[2] == 4:
        gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGRA2GRAY)
    else:
        gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)

    h, w = gray.shape[:2]
    if w < 1600 and w > 0:
        scale = 1600.0 / float(w)
        gray = cv2.resize(gray, (1600, max(1, int(round(h * scale)))), interpolation=cv2.INTER_CUBIC)
        h, w = gray.shape[:2]

    angle = _estimate_skew_angle(gray)
    if 0.2 <= abs(angle) <= 12.0:
        rot_m = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), angle, 1.0)
        gray = cv2.warpAffine(gray, rot_m, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)

    denoised = cv2.fastNlMeansDenoising(gray, h=10, templateWindowSize=7, searchWindowSize=21)
    bg = cv2.GaussianBlur(denoised, (51, 51), 0)
    normalized = cv2.divide(denoised, bg, scale=255)
    binary = cv2.adaptiveThreshold(
        normalized, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 31, 11
    )
    return binary


def _ocr_preprocessed_image(processed: np.ndarray, settings: Settings) -> tuple[str, Decimal]:
    _configure_tesseract(settings)
    pil_img = Image.fromarray(processed)
    try:
        data = pytesseract.image_to_data(
            pil_img, config=OCR_CONFIG, output_type=pytesseract.Output.DICT
        )
        text = pytesseract.image_to_string(pil_img, config=OCR_CONFIG).strip()
    except Exception as exc:
        raise OCRExtractionError(f"Tesseract OCR failed: {exc}") from exc

    confidences: list[float] = []
    for raw_conf, word in zip(data.get("conf", []), data.get("text", [])):
        if not str(word).strip():
            continue
        try:
            c = float(raw_conf)
        except (TypeError, ValueError):
            continue
        if c >= 0:
            confidences.append(c)

    if confidences:
        mean_pct = sum(confidences) / len(confidences)
        conf_dec = (Decimal(str(mean_pct)) / Decimal("100")).quantize(
            Decimal("0.0001"), rounding=ROUND_HALF_UP
        )
    else:
        conf_dec = Decimal("0.0000")

    return text, conf_dec


def extract_document_text(file_path: Path, settings: Settings) -> ExtractionResult:
    """Route PDF or image file through PyMuPDF text extraction or OpenCV + Tesseract OCR."""
    ext = file_path.suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise ExtractionError(f"Unsupported file extension '{ext}'.")

    if ext == ".pdf":
        try:
            with pymupdf.open(str(file_path)) as doc:
                page_texts = [page.get_text("text").strip() for page in doc]
                combined = "\n\n".join(t for t in page_texts if t)
                printable_count = sum(1 for ch in combined if ch.isprintable() and not ch.isspace())
                if printable_count >= DIGITAL_TEXT_MIN_CHARS:
                    return ExtractionResult(
                        raw_text=combined,
                        extraction_method="pdf_text",
                        ocr_confidence=Decimal("1.0000"),
                    )

                # Scanned PDF fallback: render every page at 300 DPI and OCR
                ocr_pages: list[str] = []
                confs: list[Decimal] = []
                for page in doc:
                    pix = page.get_pixmap(dpi=300)
                    arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
                    bgr = cv2.cvtColor(arr, cv2.COLOR_RGBA2BGR if pix.n == 4 else cv2.COLOR_RGB2BGR)
                    processed = preprocess_image_for_ocr(bgr)
                    page_text, page_conf = _ocr_preprocessed_image(processed, settings)
                    if page_text:
                        ocr_pages.append(page_text)
                    confs.append(page_conf)
        except ExtractionError:
            raise
        except Exception as exc:
            raise ExtractionError(f"Failed to process PDF '{file_path.name}': {exc}") from exc

        combined_ocr = "\n\n".join(ocr_pages).strip()
        if not combined_ocr:
            raise OCRExtractionError("OCR extracted empty text from scanned PDF.")
        avg_conf = (
            (sum(confs, Decimal("0")) / Decimal(len(confs))).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
            if confs
            else Decimal("0.0000")
        )
        return ExtractionResult(
            raw_text=combined_ocr,
            extraction_method="ocr_tesseract",
            ocr_confidence=avg_conf,
        )

    # Direct image upload (.jpg, .jpeg, .png, .tiff)
    try:
        with Image.open(file_path) as pil_img:
            pil_rgb = ImageOps.exif_transpose(pil_img).convert("RGB")
            bgr = cv2.cvtColor(np.array(pil_rgb), cv2.COLOR_RGB2BGR)
    except Exception as exc:
        raise ExtractionError(f"Failed to read image '{file_path.name}': {exc}") from exc

    processed = preprocess_image_for_ocr(bgr)
    ocr_text, conf_dec = _ocr_preprocessed_image(processed, settings)
    if not ocr_text:
        raise OCRExtractionError("OCR extracted empty text from uploaded image.")

    return ExtractionResult(
        raw_text=ocr_text,
        extraction_method="ocr_tesseract",
        ocr_confidence=conf_dec,
    )
