import logging
import secrets
from functools import lru_cache
from pathlib import Path

from pydantic import PrivateAttr
from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[2]
logger = logging.getLogger("gst_inbox.config")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(PROJECT_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    DATABASE_URL: str = "sqlite:///data/gst_inbox.db"
    STORAGE_DIR: str = "data/storage"
    INBOX_WATCH_DIR: str = "inbox_watch"
    TESSERACT_CMD: str = ""

    LLM_PROVIDER: str = "gemini"  # gemini | openai | ollama

    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-2.5-flash"

    OPENAI_API_KEY: str = ""
    OPENAI_MODEL: str = "gpt-4o-mini"
    OPENAI_BASE_URL: str = "https://api.openai.com/v1"

    OLLAMA_BASE_URL: str = "http://localhost:11434"
    OLLAMA_MODEL: str = "qwen2.5:7b"

    CORS_ORIGINS: str = "http://localhost:5173,http://localhost:8000"

    JWT_SECRET: str = ""
    JWT_EXPIRE_HOURS: int = 24
    COOKIE_SECURE: bool = False
    SEED_SAMPLE_DATA: bool = True

    _ephemeral_secret: str = PrivateAttr(default="")

    @property
    def resolved_jwt_secret(self) -> str:
        if self.JWT_SECRET.strip():
            return self.JWT_SECRET.strip()
        if not self._ephemeral_secret:
            self._ephemeral_secret = secrets.token_urlsafe(32)
            logger.warning(
                "JWT_SECRET is not set in .env; generated an ephemeral runtime secret. "
                "Set JWT_SECRET in .env before production deployment."
            )
        return self._ephemeral_secret

    @property
    def resolved_database_url(self) -> str:
        prefix = "sqlite:///"
        if self.DATABASE_URL.startswith(prefix):
            raw_path = self.DATABASE_URL[len(prefix):]
            p = Path(raw_path)
            if not p.is_absolute():
                p = (PROJECT_ROOT / p).resolve()
            p.parent.mkdir(parents=True, exist_ok=True)
            return f"sqlite:///{p.as_posix()}"
        return self.DATABASE_URL

    @property
    def resolved_storage_dir(self) -> Path:
        p = Path(self.STORAGE_DIR)
        if not p.is_absolute():
            p = (PROJECT_ROOT / p).resolve()
        p.mkdir(parents=True, exist_ok=True)
        return p

    @property
    def resolved_watch_dir(self) -> Path:
        p = Path(self.INBOX_WATCH_DIR)
        if not p.is_absolute():
            p = (PROJECT_ROOT / p).resolve()
        p.mkdir(parents=True, exist_ok=True)
        return p

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
