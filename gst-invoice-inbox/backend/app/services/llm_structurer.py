from __future__ import annotations

import json
import re
from datetime import datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any

import httpx

from app.config import Settings
from app.schemas import ExtractedInvoice


class LLMConfigError(Exception):
    """Raised when the configured LLM provider is missing required credentials or settings."""


class LLMExtractionError(Exception):
    """Raised when the LLM call fails or returns invalid structured output."""


EXTRACTION_SYSTEM_PROMPT = (
    "You are an expert Indian GST invoice parser for Chartered Accountants. "
    "Extract exact invoice header fields and every line item from the raw invoice text. "
    "Rules: "
    "1) Return strictly valid JSON matching the requested schema. "
    "2) Use exact decimal strings with 2 decimal places for all monetary totals, rates, and tax amounts "
    "(4 decimal places for quantity if fractional). Never round, guess, or alter printed invoice numbers or GSTINs. "
    "3) Convert invoice_date to YYYY-MM-DD format if present, otherwise null. "
    "4) Extract place_of_supply_code as the 2-digit Indian GST state code if shown (e.g. '27'), otherwise null. "
    "5) Set reverse_charge to true only if Reverse Charge / RCM is explicitly indicated as Yes/Applicable. "
    "6) If a field is unreadable or missing in the text, return null rather than fabricating a value."
)

INVOICE_JSON_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "supplier_name": {"type": ["string", "null"]},
        "supplier_gstin": {"type": ["string", "null"]},
        "buyer_gstin": {"type": ["string", "null"]},
        "invoice_number": {"type": ["string", "null"]},
        "invoice_date": {"type": ["string", "null"], "description": "YYYY-MM-DD or null"},
        "place_of_supply_code": {"type": ["string", "null"], "description": "2-digit state code e.g. 27"},
        "reverse_charge": {"type": "boolean"},
        "taxable_total": {"type": "string", "description": "Decimal string e.g. '1000.00'"},
        "cgst_total": {"type": "string"},
        "sgst_total": {"type": "string"},
        "igst_total": {"type": "string"},
        "cess_total": {"type": "string"},
        "round_off": {"type": "string"},
        "grand_total": {"type": "string"},
        "line_items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "line_no": {"type": "integer"},
                    "description": {"type": "string"},
                    "hsn_sac": {"type": ["string", "null"]},
                    "quantity": {"type": "string"},
                    "rate": {"type": "string"},
                    "taxable_value": {"type": "string"},
                    "gst_rate": {"type": "string"},
                    "cgst_amount": {"type": "string"},
                    "sgst_amount": {"type": "string"},
                    "igst_amount": {"type": "string"},
                    "line_total": {"type": "string"},
                },
                "required": [
                    "line_no",
                    "description",
                    "hsn_sac",
                    "quantity",
                    "rate",
                    "taxable_value",
                    "gst_rate",
                    "cgst_amount",
                    "sgst_amount",
                    "igst_amount",
                    "line_total",
                ],
                "additionalProperties": False,
            },
        },
    },
    "required": [
        "supplier_name",
        "supplier_gstin",
        "buyer_gstin",
        "invoice_number",
        "invoice_date",
        "place_of_supply_code",
        "reverse_charge",
        "taxable_total",
        "cgst_total",
        "sgst_total",
        "igst_total",
        "cess_total",
        "round_off",
        "grand_total",
        "line_items",
    ],
    "additionalProperties": False,
}

DATE_FORMATS = (
    "%Y-%m-%d",
    "%d/%m/%Y",
    "%d-%m-%Y",
    "%d.%m.%Y",
    "%d-%b-%Y",
    "%d %b %Y",
    "%d-%B-%Y",
    "%d %B %Y",
    "%d/%m/%y",
    "%d-%m-%y",
    "%Y/%m/%d",
)


def clean_gstin(value: Any) -> str | None:
    if value is None:
        return None
    cleaned = re.sub(r"[\s\-]+", "", str(value)).upper()
    return cleaned or None


def normalize_indian_date(value: Any) -> str | None:
    if value is None:
        return None
    s = re.sub(r"\s+", " ", str(value).strip())
    if not s or s.lower() in {"null", "none", "n/a", "na", "-"}:
        return None
    for fmt in DATE_FORMATS:
        try:
            return datetime.strptime(s, fmt).date().isoformat()
        except ValueError:
            continue
    return None


def clean_decimal_str(value: Any, scale: str = "0.01") -> str:
    if value is None or str(value).strip() == "":
        return str(Decimal("0").quantize(Decimal(scale)))
    raw = str(value).strip()
    is_paren_neg = raw.startswith("(") and raw.endswith(")")
    if is_paren_neg:
        raw = raw[1:-1]
    cleaned = re.sub(r"(?i)(?:rs\.?|inr|₹|,|\s+)", "", raw)
    if is_paren_neg and not cleaned.startswith("-"):
        cleaned = f"-{cleaned}"
    try:
        dec = Decimal(cleaned).quantize(Decimal(scale), rounding=ROUND_HALF_UP)
        return str(dec)
    except (InvalidOperation, ValueError) as exc:
        raise ValueError(f"Invalid decimal value '{value}'") from exc


def sanitize_extracted_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Deterministic post-parsing sanitizer for GSTINs, Indian dates, and INR amounts."""
    data = dict(payload)
    data["supplier_gstin"] = clean_gstin(data.get("supplier_gstin"))
    data["buyer_gstin"] = clean_gstin(data.get("buyer_gstin"))
    data["invoice_date"] = normalize_indian_date(data.get("invoice_date"))

    if data.get("invoice_number") is not None:
        inv_no = str(data["invoice_number"]).strip()
        data["invoice_number"] = inv_no or None

    for key in (
        "taxable_total",
        "cgst_total",
        "sgst_total",
        "igst_total",
        "cess_total",
        "round_off",
        "grand_total",
    ):
        data[key] = clean_decimal_str(data.get(key), "0.01")

    sanitized_items: list[dict[str, Any]] = []
    for idx, raw_item in enumerate(data.get("line_items") or [], start=1):
        item = dict(raw_item)
        item["line_no"] = int(item.get("line_no") or idx)
        item["quantity"] = clean_decimal_str(item.get("quantity"), "0.0001")
        for key in (
            "rate",
            "taxable_value",
            "gst_rate",
            "cgst_amount",
            "sgst_amount",
            "igst_amount",
            "line_total",
        ):
            item[key] = clean_decimal_str(item.get(key), "0.01")
        sanitized_items.append(item)

    data["line_items"] = sanitized_items
    return data


def _strip_json_fences(raw: str) -> str:
    cleaned = raw.strip()
    match = re.match(r"^```(?:json)?\s*(.*?)\s*```$", cleaned, flags=re.DOTALL | re.IGNORECASE)
    return match.group(1).strip() if match else cleaned


def _gemini_schema() -> dict[str, Any]:
    def _convert(node: Any) -> Any:
        if isinstance(node, dict):
            out: dict[str, Any] = {}
            for k, v in node.items():
                if k == "additionalProperties":
                    continue
                if k == "type" and isinstance(v, list):
                    non_null = [t for t in v if t != "null"]
                    out["type"] = non_null[0] if non_null else "string"
                    if "null" in v:
                        out["nullable"] = True
                else:
                    out[k] = _convert(v)
            return out
        if isinstance(node, list):
            return [_convert(item) for item in node]
        return node

    return _convert(INVOICE_JSON_SCHEMA)


def _call_gemini(prompt: str, settings: Settings) -> str:
    if not settings.GEMINI_API_KEY.strip():
        raise LLMConfigError(
            "LLM_PROVIDER is set to 'gemini', but GEMINI_API_KEY is not configured in .env. "
            "Set GEMINI_API_KEY in gst-invoice-inbox/.env (or switch LLM_PROVIDER to openai or ollama)."
        )
    from google import genai
    from google.genai import types

    client = genai.Client(api_key=settings.GEMINI_API_KEY.strip())
    response = client.models.generate_content(
        model=settings.GEMINI_MODEL,
        contents=prompt,
        config=types.GenerateContentConfig(
            system_instruction=EXTRACTION_SYSTEM_PROMPT,
            temperature=0,
            response_mime_type="application/json",
            response_schema=_gemini_schema(),
        ),
    )
    if not response.text:
        raise LLMExtractionError("Gemini returned an empty response.")
    return response.text


def _call_openai(prompt: str, settings: Settings) -> str:
    if not settings.OPENAI_API_KEY.strip():
        raise LLMConfigError(
            "LLM_PROVIDER is set to 'openai', but OPENAI_API_KEY is not configured in .env. "
            "Set OPENAI_API_KEY in gst-invoice-inbox/.env (or switch LLM_PROVIDER to gemini or ollama)."
        )
    url = f"{settings.OPENAI_BASE_URL.rstrip('/')}/chat/completions"
    payload = {
        "model": settings.OPENAI_MODEL,
        "temperature": 0,
        "messages": [
            {"role": "system", "content": EXTRACTION_SYSTEM_PROMPT},
            {"role": "user", "content": prompt},
        ],
        "response_format": {
            "type": "json_schema",
            "json_schema": {
                "name": "extracted_gst_invoice",
                "strict": True,
                "schema": INVOICE_JSON_SCHEMA,
            },
        },
    }
    headers = {"Authorization": f"Bearer {settings.OPENAI_API_KEY.strip()}"}
    with httpx.Client(timeout=60.0) as client:
        resp = client.post(url, json=payload, headers=headers)
        if resp.status_code >= 400:
            raise LLMExtractionError(f"OpenAI API error ({resp.status_code}): {resp.text[:300]}")
        data = resp.json()
    return data["choices"][0]["message"]["content"]


def _call_ollama(prompt: str, settings: Settings) -> str:
    if not settings.OLLAMA_BASE_URL.strip() or not settings.OLLAMA_MODEL.strip():
        raise LLMConfigError(
            "LLM_PROVIDER is set to 'ollama', but OLLAMA_BASE_URL or OLLAMA_MODEL is missing in .env."
        )
    url = f"{settings.OLLAMA_BASE_URL.rstrip('/')}/api/chat"
    payload = {
        "model": settings.OLLAMA_MODEL,
        "stream": False,
        "options": {"temperature": 0},
        "format": INVOICE_JSON_SCHEMA,
        "messages": [
            {"role": "system", "content": EXTRACTION_SYSTEM_PROMPT},
            {"role": "user", "content": prompt},
        ],
    }
    try:
        with httpx.Client(timeout=90.0) as client:
            resp = client.post(url, json=payload)
    except httpx.ConnectError as exc:
        raise LLMConfigError(
            f"Cannot connect to Ollama at {settings.OLLAMA_BASE_URL}. "
            "Start Ollama or set GEMINI_API_KEY / OPENAI_API_KEY in .env."
        ) from exc

    if resp.status_code >= 400:
        raise LLMExtractionError(f"Ollama API error ({resp.status_code}): {resp.text[:300]}")
    return resp.json()["message"]["content"]


def _invoke_provider(prompt: str, settings: Settings) -> str:
    provider = settings.LLM_PROVIDER.strip().lower()
    if provider == "gemini":
        return _call_gemini(prompt, settings)
    if provider == "openai":
        return _call_openai(prompt, settings)
    if provider == "ollama":
        return _call_ollama(prompt, settings)
    raise LLMConfigError(
        f"Unsupported LLM_PROVIDER='{settings.LLM_PROVIDER}'. Set LLM_PROVIDER to gemini, openai, or ollama in .env."
    )


def extract_invoice_with_llm(raw_text: str, settings: Settings) -> tuple[ExtractedInvoice, str]:
    """Run strict-schema LLM extraction with deterministic sanitization and 1 retry on schema failure."""
    base_prompt = f"Extract structured GST invoice JSON from this text:\n\n{raw_text}"
    last_error: Exception | None = None
    prompt = base_prompt

    for attempt in range(2):
        raw_json = _invoke_provider(prompt, settings)
        cleaned_json = _strip_json_fences(raw_json)
        try:
            parsed = json.loads(cleaned_json)
            if not isinstance(parsed, dict):
                raise ValueError("Top-level LLM output must be a JSON object.")
            sanitized = sanitize_extracted_payload(parsed)
            validated = ExtractedInvoice.model_validate(sanitized)
            return validated, json.dumps(sanitized)
        except Exception as exc:
            last_error = exc
            if attempt == 0:
                prompt = (
                    f"{base_prompt}\n\n"
                    f"Previous attempt failed schema validation with error: {exc}. "
                    "Return valid JSON matching the exact schema."
                )

    raise LLMExtractionError(
        f"LLM output failed ExtractedInvoice validation after 1 retry: {last_error}"
    )
