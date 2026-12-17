$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $RepoRoot

if (-not (Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
    Write-Host "Created .env from .env.example (edit JWT_SECRET and LLM keys as needed)."
}

if (-not (Test-Path "frontend/dist/index.html")) {
    Write-Host "Building frontend/dist..."
    Push-Location "frontend"
    npm install
    npm run build
    Pop-Location
}

if (-not (Test-Path "synthetic_dataset/ground_truth.json")) {
    Write-Host "Generating synthetic_dataset..."
    python "scripts/generate_synthetic_dataset.py"
}

Write-Host "Starting GST Invoice Inbox on http://127.0.0.1:8000 ..."
Set-Location "backend"
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
