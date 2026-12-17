from __future__ import annotations

import logging
import shutil
import time
from pathlib import Path
from typing import Optional

from sqlalchemy import select
from watchdog.events import FileSystemEvent, FileSystemEventHandler
from watchdog.observers import Observer

from app.config import Settings, get_settings
from app.database import Base, SessionLocal, engine
from app.main import seed_initial_data
from app.models import Client, FinancialYear, Invoice
from app.services.extractor import ALLOWED_EXTENSIONS
from app.services.pipeline import enqueue_invoice_file, process_invoice_job

logger = logging.getLogger("gst_inbox.watcher")
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")

IGNORED_DIRS = {"_processed", "_failed"}


def _move_unique(src: Path, dest_dir: Path) -> Path:
    dest_dir.mkdir(parents=True, exist_ok=True)
    target = dest_dir / src.name
    if target.exists():
        stem, suffix = src.stem, src.suffix
        target = dest_dir / f"{stem}_{int(time.time() * 1000)}{suffix}"
    shutil.move(str(src), str(target))
    return target


def wait_for_stable_file(file_path: Path, initial_wait: float = 2.0) -> bool:
    """Wait 2s after creation and confirm file size stops changing before ingesting."""
    if initial_wait > 0:
        time.sleep(initial_wait)
    if not file_path.is_file():
        return False
    prev_size = -1
    for _ in range(5):
        if not file_path.is_file():
            return False
        curr_size = file_path.stat().st_size
        if curr_size > 0 and curr_size == prev_size:
            return True
        prev_size = curr_size
        time.sleep(0.5)
    return file_path.is_file() and file_path.stat().st_size > 0


def ingest_watched_file(
    file_path: Path,
    settings: Optional[Settings] = None,
    session_factory=None,
) -> Optional[int]:
    """Ingest a file from inbox_watch/<client_code>/<fy_label>/<file> and move to _processed or _failed."""
    cfg = settings or get_settings()
    sf = session_factory or SessionLocal
    watch_root = cfg.resolved_watch_dir.resolve()
    resolved = file_path.resolve()

    try:
        rel = resolved.relative_to(watch_root)
    except ValueError:
        return None

    if any(part in IGNORED_DIRS for part in rel.parts):
        return None
    if resolved.name.startswith(".") or resolved.suffix.lower() in {".tmp", ".part", ".crdownload"}:
        return None

    # Expected: <client_code>/<fy_label>/<filename>
    if len(rel.parts) != 3:
        _move_unique(resolved, watch_root / "_failed")
        logger.warning("Ignored %s: expected <client_code>/<fy_label>/<filename>", rel)
        return None

    client_code, fy_label, _ = rel.parts
    folder_base = watch_root / client_code / fy_label

    if resolved.suffix.lower() not in ALLOWED_EXTENSIONS:
        _move_unique(resolved, folder_base / "_failed")
        logger.warning("Unsupported extension for %s; moved to _failed", rel)
        return None

    with sf() as db:
        client = db.scalar(select(Client).where(Client.code == client_code))
        if client is None:
            _move_unique(resolved, folder_base / "_failed")
            logger.warning("Unknown client '%s'; moved %s to _failed", client_code, resolved.name)
            return None

        fy = db.scalar(
            select(FinancialYear).where(
                FinancialYear.client_id == client.id, FinancialYear.label == fy_label
            )
        )
        if fy is None:
            _move_unique(resolved, folder_base / "_failed")
            logger.warning(
                "Unknown FY '%s' for client '%s'; moved %s to _failed", fy_label, client_code, resolved.name
            )
            return None

        content = resolved.read_bytes()
        try:
            invoice = enqueue_invoice_file(
                db=db,
                settings=cfg,
                client=client,
                fy=fy,
                filename=resolved.name,
                content_type=None,
                content=content,
                source="watched_folder",
            )
        except ValueError as exc:
            _move_unique(resolved, folder_base / "_failed")
            logger.warning("Invalid file bytes for %s (%s); moved to _failed", resolved.name, exc)
            return None
        invoice_id = invoice.id

    process_invoice_job(invoice_id, settings=cfg, session_factory=sf)

    with sf() as db:
        processed_inv = db.get(Invoice, invoice_id)
        if processed_inv is not None and processed_inv.status == "FAILED":
            _move_unique(resolved, folder_base / "_failed")
            logger.warning("Invoice #%s failed (%s); moved to _failed", invoice_id, processed_inv.error_message)
        else:
            _move_unique(resolved, folder_base / "_processed")
            logger.info("Ingested watched file %s -> Invoice #%s (%s)", resolved.name, invoice_id, processed_inv.status if processed_inv else "?")

    return invoice_id


class InboxWatchHandler(FileSystemEventHandler):
    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def _handle(self, path_str: str) -> None:
        path = Path(path_str)
        if any(part in IGNORED_DIRS for part in path.parts):
            return
        if wait_for_stable_file(path, initial_wait=2.0):
            ingest_watched_file(path, settings=self.settings)

    def on_created(self, event: FileSystemEvent) -> None:
        if not event.is_directory:
            self._handle(event.src_path)

    def on_moved(self, event: FileSystemEvent) -> None:
        if not event.is_directory and hasattr(event, "dest_path"):
            self._handle(event.dest_path)


def run_watcher() -> None:
    settings = get_settings()
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        seed_initial_data(db)

    watch_dir = settings.resolved_watch_dir
    for client_dir in ("sharma-traders/2025-26", "patel-hardware/2025-26"):
        (watch_dir / client_dir).mkdir(parents=True, exist_ok=True)

    logger.info("Watching folder: %s", watch_dir)
    handler = InboxWatchHandler(settings)
    observer = Observer()
    observer.schedule(handler, str(watch_dir), recursive=True)
    observer.start()
    try:
        while True:
            time.sleep(1.0)
    except KeyboardInterrupt:
        observer.stop()
    observer.join()


if __name__ == "__main__":
    run_watcher()
