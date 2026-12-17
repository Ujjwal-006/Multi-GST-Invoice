# GST Invoice Inbox (Day 2)

Self-hosted local web application (FastAPI + SQLite WAL + React/Vite/Tailwind) for Indian CA firms to ingest, extract (PyMuPDF + OpenCV/Tesseract OCR), validate, and inspect client GST purchase invoices.

## 1. Environment Setup

```bash
cp .env.example .env
# Edit .env and set GEMINI_API_KEY (or OPENAI_API_KEY / OLLAMA_BASE_URL)
# On Windows, set TESSERACT_CMD=C:\Program Files\Tesseract-OCR\tesseract.exe if not on PATH
```

Install backend + generator Python dependencies:

```bash
cd backend
pip install -r requirements.txt
```

Install frontend dependencies:

```bash
cd frontend
npm install
```

## 2. Generate 150 Synthetic GST Invoices

From `gst-invoice-inbox/`:

```bash
python scripts/generate_synthetic_dataset.py
```

Outputs `synthetic_dataset/pdfs/`, `synthetic_dataset/scans/`, and `synthetic_dataset/ground_truth.json`.

## 3. Run Locally (Single-Port Port 8000)

**Docker Compose (recommended when Docker is installed):**

```bash
docker compose up -d --build
```

**Windows / Linux Native Fallback:**

```powershell
.\scripts\run_local.ps1
```

Open `http://localhost:8000` and sign in with a seeded account:
- `admin@cafirm.local` / `Admin@123`
- `reviewer@cafirm.local` / `Reviewer@123`
- `uploader@cafirm.local` / `Uploader@123`

## 4. Run Tests & Accuracy Harness

```bash
python -m pytest backend/tests -v
python scripts/eval_accuracy.py --limit 10
```
