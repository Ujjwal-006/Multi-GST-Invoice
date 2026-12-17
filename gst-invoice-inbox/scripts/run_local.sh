#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

if [ ! -f ".env" ]; then
  cp .env.example .env
  echo "Created .env from .env.example (edit JWT_SECRET and LLM keys as needed)."
fi

if [ ! -f "frontend/dist/index.html" ]; then
  echo "Building frontend/dist..."
  (cd frontend && npm install && npm run build)
fi

if [ ! -f "synthetic_dataset/ground_truth.json" ]; then
  echo "Generating synthetic_dataset..."
  python3 scripts/generate_synthetic_dataset.py
fi

echo "Starting GST Invoice Inbox on http://0.0.0.0:8000 ..."
cd backend
exec uvicorn app.main:app --host 0.0.0.0 --port 8000
