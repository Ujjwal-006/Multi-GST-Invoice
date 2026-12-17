from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.auth import require_roles
from app.database import get_db
from app.models import Client, FinancialYear, User
from app.schemas import ClientCreate, ClientOut, FinancialYearCreate, FinancialYearOut

router = APIRouter(prefix="/api/clients", tags=["clients"])


@router.get("", response_model=list[ClientOut])
def list_clients(
    _user: User = Depends(require_roles("admin", "reviewer", "uploader")),
    db: Session = Depends(get_db),
) -> list[Client]:
    stmt = (
        select(Client)
        .options(selectinload(Client.financial_years))
        .order_by(Client.id.asc())
    )
    return list(db.scalars(stmt).all())


@router.post("", response_model=ClientOut, status_code=status.HTTP_201_CREATED)
def create_client(
    payload: ClientCreate,
    _admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
) -> Client:
    existing = db.scalar(select(Client).where(Client.code == payload.code))
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Client code '{payload.code}' already exists.",
        )

    client = Client(**payload.model_dump())
    db.add(client)
    db.commit()
    db.refresh(client)
    return db.scalar(
        select(Client).options(selectinload(Client.financial_years)).where(Client.id == client.id)
    )


@router.get("/{client_id}/financial-years", response_model=list[FinancialYearOut])
def list_financial_years(
    client_id: int,
    _user: User = Depends(require_roles("admin", "reviewer", "uploader")),
    db: Session = Depends(get_db),
) -> list[FinancialYear]:
    client = db.get(Client, client_id)
    if not client:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found.")
    stmt = (
        select(FinancialYear)
        .where(FinancialYear.client_id == client_id)
        .order_by(FinancialYear.start_date.desc())
    )
    return list(db.scalars(stmt).all())


@router.post(
    "/{client_id}/financial-years",
    response_model=FinancialYearOut,
    status_code=status.HTTP_201_CREATED,
)
def create_financial_year(
    client_id: int,
    payload: FinancialYearCreate,
    _admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
) -> FinancialYear:
    client = db.get(Client, client_id)
    if not client:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found.")
    if payload.end_date <= payload.start_date:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="end_date must be after start_date.",
        )

    existing = db.scalar(
        select(FinancialYear).where(
            FinancialYear.client_id == client_id, FinancialYear.label == payload.label
        )
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Financial year '{payload.label}' already exists for this client.",
        )

    fy = FinancialYear(client_id=client_id, **payload.model_dump())
    db.add(fy)
    db.commit()
    db.refresh(fy)
    return fy
