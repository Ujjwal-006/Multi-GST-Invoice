# GST Invoice Inbox

Self-hosted web application (**FastAPI + SQLite WAL + React + TypeScript + Vite + Tailwind CSS**) for Indian CA practices to ingest supplier purchase invoices (PDFs & scans), extract structured fields (PyMuPDF + OpenCV/Tesseract OCR + optional LLM structuring), run deterministic integer-paise Indian GST validation, review side-by-side, and export verified TallyPrime XML and Excel registers.

## Key Capabilities

### Public Overview & Authentication
- **Landing Overview (`/`)**: Sticky pipeline walkthrough, interactive GST rule simulator, layered architecture deck, and categorized FAQ.
- **Workspace Login (`/login`)**: HttpOnly cookie-backed session authentication with a **Practice Staff Role** `AvatarFanOut` selector (dev quick-fill credentials are strictly gated to `import.meta.env.DEV` and excluded from production bundles).

### Role-Based Workspace (`/app/*`)
- **Uploader (`2` tabs)**: `Dashboard` and `Inbox & Upload`. Clicking KPI status cards routes to the filtered `Inbox & Upload` queue.
- **Reviewer & Admin (`5` tabs)**: `Dashboard`, `Inbox & Upload`, `Review Queue`, `Exports`, and `Audit Log`. Admins also have access to `GET /api/users` in the sidebar staff directory.

### Workspace Modules
- **Dashboard (`/app/dashboard`)**: Sticky two-tone Client GST card with `Client` / `All Firm` scope toggle, `Quick Client Switch` (`AvatarFanOut`), clickable KPI status cards, interactive SVG workflow donut, monthly invoice volume chart, top validation issues, and recent practice activity.
- **Inbox & Upload (`/app/inbox`)**: Multi-file drag-and-drop dropzone (`.pdf`, `.jpg`, `.jpeg`, `.png`, `.tiff`, `.tif`), automatic 2-second polling for `QUEUED` / `EXTRACTING` bills, status pill & search filtering, and sticky invoice detail inspector.
- **Review Queue (`/app/review`)**: Collapsible prioritized queue rail, `pdfjs-dist` document viewer (zoom, rotate, fit-to-width, multi-page navigation), editable header & line-item GST fields, integer-paise `Auto-Sum`, clickable validation findings, `Bulk Approve Ready`, and `Ctrl+S` (Save & Re-Validate) / `Ctrl+Enter` (Approve & Next) shortcuts.
- **Exports (`/app/exports`)**: Strictly `APPROVED` invoices scoped by client, financial year, and month. Includes summary KPI cards, **TallyPrime Purchase XML**, **Tally Masters XML**, **Ledger-Wise CSV**, **Purchase Register (`.xlsx` / `.csv`)** with live `Table | Raw CSV` preview, a 3-column **Approved Tax Invoice Cards** grid, individual Tax Invoice paper preview modal, and an **Approved Invoices** table with `Export All XML` and per-row `Preview` / `Export` actions.
- **Audit Log (`/app/audit`)**: Sticky filter bar (staff member, action, invoice search) and date-grouped immutable `old → new` diff stream.
- **Night Mode & Notification Toast Stack**: Fountain-ink spread animation (`InkWipeOverlay`) for Night Mode while preserving semantic colors on numbers, GST totals, and badges, paired with a stacked floating `ToastStack` tray and top-bar Bell notification stack.

---

## 1. Environment Setup

```bash
cp .env.example .env
# Edit .env and set GEMINI_API_KEY (or OPENAI_API_KEY / OLLAMA_BASE_URL)
# On Windows, set TESSERACT_CMD=C:\Program Files\Tesseract-OCR\tesseract.exe if not on PATH
```

Install backend Python dependencies:

```bash
cd backend
pip install -r requirements.txt
```

Install and build frontend assets:

```bash
cd frontend
npm install
npm run build
```

---

## 2. Generate Synthetic GST Invoices (Optional)

From `gst-invoice-inbox/`:

```bash
python scripts/generate_synthetic_dataset.py
```

Outputs `synthetic_dataset/pdfs/`, `synthetic_dataset/scans/`, and `synthetic_dataset/ground_truth.json`.

---

## 3. Run Locally (Single Port `8000`)

**Docker Compose (recommended when Docker is installed):**

```bash
docker compose up -d --build
```

**Windows / Linux Native Fallback:**

```powershell
.\scripts\run_local.ps1
```

Or launch FastAPI directly from `gst-invoice-inbox/backend/`:

```powershell
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Open `http://127.0.0.1:8000` and sign in with a seeded account:
- `admin@cafirm.local` / `Admin@123`
- `reviewer@cafirm.local` / `Reviewer@123`
- `uploader@cafirm.local` / `Uploader@123`

---

## 4. Run Tests & Builds

Backend regression suite (from `gst-invoice-inbox/`):

```bash
python -m pytest backend/tests -v
python scripts/eval_accuracy.py --limit 10
```

Frontend TypeScript check & production build (from `gst-invoice-inbox/frontend/`):

```bash
npm run build
```
