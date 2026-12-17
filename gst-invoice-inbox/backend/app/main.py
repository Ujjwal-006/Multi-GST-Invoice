from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text
from sqlalchemy.orm import Session

import app.config as app_config
from app.config import PROJECT_ROOT
from app.database import Base, SessionLocal, engine
from app.routers.auth import router as auth_router
from app.routers.auth import users_router
from app.routers.clients import router as clients_router
from app.routers.dashboard import router as dashboard_router
from app.routers.exports import router as exports_router
from app.routers.invoices import review_router
from app.routers.invoices import router as invoices_router
from app.seed import run_startup_seed, seed_clients_and_fys, seed_users


def seed_initial_data(db: Session) -> None:
    """Seed staff users and baseline clients/FY (used by unit tests & startup)."""
    seed_users(db)
    seed_clients_and_fys(db, include_rao=False)


def _ensure_sqlite_columns() -> None:
    """Safely add newer columns if an existing Day 1 SQLite database is present."""
    with engine.begin() as conn:
        cols = {row[1] for row in conn.execute(text("PRAGMA table_info(invoices)")).fetchall()}
        if "error_message" not in cols:
            conn.execute(text("ALTER TABLE invoices ADD COLUMN error_message TEXT"))


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = app_config.get_settings()
    settings.resolved_storage_dir.mkdir(parents=True, exist_ok=True)
    settings.resolved_watch_dir.mkdir(parents=True, exist_ok=True)
    _ = settings.resolved_jwt_secret
    Base.metadata.create_all(bind=engine)
    _ensure_sqlite_columns()
    with SessionLocal() as db:
        run_startup_seed(db, settings)
    yield


def create_app() -> FastAPI:
    settings = app_config.get_settings()
    application = FastAPI(title="GST Invoice Inbox API", version="0.4.0", lifespan=lifespan)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    application.include_router(auth_router)
    application.include_router(users_router)
    application.include_router(clients_router)
    application.include_router(invoices_router)
    application.include_router(review_router)
    application.include_router(exports_router)
    application.include_router(dashboard_router)

    @application.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    # Single-port SPA serving when frontend/dist exists
    dist_dir = (PROJECT_ROOT / "frontend" / "dist").resolve()
    index_file = dist_dir / "index.html"
    if index_file.is_file():
        assets_dir = dist_dir / "assets"
        if assets_dir.is_dir():
            application.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @application.get("/{full_path:path}", include_in_schema=False)
        def serve_spa(full_path: str) -> FileResponse:
            if full_path == "api" or full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="API endpoint not found.")
            candidate = (dist_dir / full_path).resolve()
            try:
                candidate.relative_to(dist_dir)
                if full_path and candidate.is_file():
                    return FileResponse(str(candidate))
            except ValueError:
                pass
            return FileResponse(str(index_file))

    return application


app = create_app()
