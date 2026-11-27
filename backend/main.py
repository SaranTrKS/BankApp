import hashlib
import os
import re
import secrets
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta

from fastapi import Depends, FastAPI, HTTPException, Query, Request, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import false
from sqlalchemy.orm import Session

import auth
import branches
import email_service
import manager_config
import models
import phone_auth
import schemas
from database import Base, engine, get_db, run_migrations

Base.metadata.create_all(bind=engine)
run_migrations()

app = FastAPI(title="BankApp API")

# Local dev origins always work; add production frontend URLs (e.g. your Vercel
# domain) via the ALLOWED_ORIGINS env var — comma-separated, no spaces.
# See docs/deployment.md.
_default_origins = ["http://localhost:4200", "http://127.0.0.1:4200"]
_extra_origins = [o.strip() for o in os.environ.get("ALLOWED_ORIGINS", "").split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_default_origins + _extra_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health():
    return {"status": "ok"}


OTP_TTL_MINUTES = 10
MAX_OTP_ATTEMPTS = 5


def _derive_unique_username(db: Session, email: str) -> str:
    """Derive a display username from the email's local part, de-duplicated."""
    base = re.sub(r"[^a-zA-Z0-9_]", "", email.split("@")[0]).lower() or "user"
    base = base[:40]
    candidate = base
    suffix = 1
    while db.query(models.User).filter(models.User.username == candidate).first() is not None:
        suffix += 1
        candidate = f"{base}{suffix}"
    return candidate


def _hash_otp(otp: str) -> str:
    return hashlib.sha256(otp.encode("utf-8")).hexdigest()


def _generate_and_send_otp(user: models.User, db: Session) -> None:
    if not manager_config.BREVO_API_KEY or not manager_config.FROM_EMAIL:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Email sign-in isn't configured yet — set the BREVO_API_KEY env var and FROM_EMAIL in backend/manager_config.py.",
        )
    code = f"{secrets.randbelow(1_000_000):06d}"
    user.otp_hash = _hash_otp(code)
    user.otp_expires_at = datetime.utcnow() + timedelta(minutes=OTP_TTL_MINUTES)
    user.otp_attempts = 0
    db.commit()
    try:
        email_service.send_otp_email(
            manager_config.BREVO_API_KEY, manager_config.FROM_EMAIL, manager_config.FROM_NAME, user.email, code
        )
    except email_service.EmailSendError:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Could not send the verification email. Please try again shortly.",
        )


def _is_staff_email(email: str) -> bool:
    return email in manager_config.SUPER_MANAGER_EMAILS or email in branches.BRANCH_BY_EMAIL


def _resync_role(user: models.User) -> None:
    """Re-derive role (and a manager's branch) from the email on every sign-in.
    Super manager is checked first: the Head Office email (201) is both a
    super manager and a branch email, and must be a super manager."""
    # An unverified (or missing) email never grants a staff role.
    email = (user.email or "").lower() if user.email_verified else ""
    branch = branches.BRANCH_BY_EMAIL.get(email)
    if email in manager_config.SUPER_MANAGER_EMAILS:
        user.role = "super_manager"
        user.branch_code = None
    elif branch is not None:
        user.role = "manager"
        user.branch_code = branch.code
    else:
        # Customers keep the branch they chose at signup.
        user.role = "customer"


@app.post("/auth/signup", status_code=status.HTTP_201_CREATED)
def signup(payload: schemas.SignupRequest, db: Session = Depends(get_db)):
    email = payload.email.lower()
    if payload.branch_code not in branches.BRANCHES_BY_CODE:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Please choose a valid branch.")
    existing = db.query(models.User).filter(models.User.email == email).first()
    if _mobile_taken(db, payload.mobile, exclude_id=existing.id if existing else None):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This mobile number is already registered to another account — sign in with it instead.",
        )
    if existing is not None:
        if existing.email_verified:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="An account with this email already exists — please sign in instead.",
            )
        # An earlier signup attempt never got verified (e.g. the OTP email failed
        # to send, or they just never finished). Stage the new details in the
        # pending_* columns rather than overwriting full_name/age/mobile directly
        # — those only get committed once the OTP is actually verified, so nobody
        # can clobber an existing account's real profile just by knowing its email.
        user = existing
    else:
        user = models.User(
            username=_derive_unique_username(db, email),
            email=email,
            email_verified=False,
            role="customer",
        )
        db.add(user)
    user.pending_full_name = payload.full_name
    user.pending_age = payload.age
    user.pending_mobile = payload.mobile
    user.pending_branch_code = payload.branch_code
    db.commit()
    db.refresh(user)
    _generate_and_send_otp(user, db)
    return {"status": "otp_sent"}


@app.post("/auth/request-otp")
def request_otp(payload: schemas.RequestOtpRequest, db: Session = Depends(get_db)):
    email = payload.email.lower()
    user = db.query(models.User).filter(models.User.email == email).first()
    if user is None:
        if not _is_staff_email(email):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No account found for this email — please sign up.")
        # Managers/super managers never fill in the customer signup form (age,
        # branch...): their account is created here and their role/branch is
        # set from the email once the OTP is verified.
        user = models.User(
            username=_derive_unique_username(db, email),
            email=email,
            email_verified=False,
            role="customer",
        )
        db.add(user)
        db.commit()
        db.refresh(user)
    _generate_and_send_otp(user, db)
    return {"status": "otp_sent"}


def _check_email_otp(user: models.User | None, otp: str, db: Session) -> models.User:
    """Validate an emailed code (hashed, 10-minute expiry, 5 attempts) and clear it."""
    if user is None or user.otp_hash is None or user.otp_expires_at is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="No pending verification for this email — request a new code.")
    if datetime.utcnow() > user.otp_expires_at:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="This code has expired — request a new one.")
    if user.otp_attempts >= MAX_OTP_ATTEMPTS:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many incorrect attempts — request a new code.")
    if _hash_otp(otp) != user.otp_hash:
        user.otp_attempts += 1
        db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect code. Please try again.")
    user.email_verified = True
    user.otp_hash = None
    user.otp_expires_at = None
    user.otp_attempts = 0
    return user


def _mobile_taken(db: Session, mobile: str | None, exclude_id: int | None = None) -> bool:
    """A mobile counts as taken if another account verified it, or another account with a
    verified email has it on its profile (one person, one account)."""
    if not mobile:
        return False
    query = db.query(models.User).filter(
        models.User.mobile == mobile,
        (models.User.mobile_verified == True) | (models.User.email_verified == True),  # noqa: E712
    )
    if exclude_id is not None:
        query = query.filter(models.User.id != exclude_id)
    return db.query(query.exists()).scalar()


def _mark_mobile_verified(db: Session, user: models.User, mobile: str) -> None:
    if _mobile_taken(db, mobile, exclude_id=user.id):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This mobile number is already linked to another account.")
    user.mobile = mobile
    user.mobile_verified = True


def _token_fields(user: models.User) -> dict:
    return {
        "access_token": auth.create_access_token(user),
        "role": user.role,
        "username": user.username,
        "branch_code": user.branch_code,
        "branch_name": user.branch_name,
    }


@app.post("/auth/verify-otp", response_model=schemas.Token)
def verify_otp(payload: schemas.VerifyOtpRequest, db: Session = Depends(get_db)):
    email = payload.email.lower()
    user = _check_email_otp(db.query(models.User).filter(models.User.email == email).first(), payload.otp, db)
    # Only now — proof that this caller actually controls the inbox — does any
    # staged signup data become the real profile.
    if user.pending_full_name is not None:
        user.full_name = user.pending_full_name
        user.age = user.pending_age
        user.mobile = user.pending_mobile
        user.branch_code = user.pending_branch_code
        user.pending_full_name = None
        user.pending_age = None
        user.pending_mobile = None
        user.pending_branch_code = None
    # Finishing a phone signup that included an email: the phone was already verified.
    if payload.phone_proof:
        try:
            proven_mobile = phone_auth.read_phone_proof(payload.phone_proof)
        except phone_auth.PhoneTokenError as exc:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc))
        if proven_mobile == user.mobile:
            _mark_mobile_verified(db, user, proven_mobile)
    _resync_role(user)
    db.commit()
    db.refresh(user)
    return schemas.Token(**_token_fields(user))


# ---------------------------------------------------------------------------
# Phone (SMS) sign-in via Firebase — see docs/auth-and-manager.md
# ---------------------------------------------------------------------------

STAFF_PHONE_MESSAGE = "Managers and super managers sign in with their email address."


def _phone_users(db: Session, mobile: str):
    return db.query(models.User).filter(models.User.mobile == mobile)


def _reject_staff(user: models.User) -> None:
    if user.role in auth.MANAGER_ROLES or (user.email and user.email_verified and _is_staff_email(user.email.lower())):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=STAFF_PHONE_MESSAGE)


def _link_candidate(db: Session, mobile: str) -> models.User | None:
    """An existing email account whose profile has this (not yet verified) mobile.
    More than one such account means we can't tell which is theirs."""
    rows = _phone_users(db, mobile).filter(models.User.email_verified == True, models.User.mobile_verified == False).all()  # noqa: E712
    if len(rows) > 1:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This number is on more than one account. Please sign in with your email address.",
        )
    return rows[0] if rows else None


def _email_hint(email: str) -> str:
    name, _, domain = email.partition("@")
    return f"{name[:2]}{'•' * max(1, len(name) - 2)}@{domain}"


def _read_proof(proof: str) -> str:
    try:
        return phone_auth.read_phone_proof(proof)
    except phone_auth.PhoneTokenError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc))


@app.post("/auth/phone/start")
def phone_start(payload: schemas.PhoneStartRequest, request: Request, db: Session = Depends(get_db)):
    """Asked before the browser lets Firebase send an SMS: enforces the 60-second resend
    wait and the daily limit per number, and keeps staff on email sign-in."""
    for user in _phone_users(db, payload.mobile).all():
        _reject_staff(user)
    now = datetime.utcnow()
    recent = (
        db.query(models.PhoneOtpRequest)
        .filter(models.PhoneOtpRequest.mobile == payload.mobile, models.PhoneOtpRequest.created_at >= now - timedelta(days=1))
        .order_by(models.PhoneOtpRequest.created_at.desc())
        .all()
    )
    if recent:
        wait = manager_config.PHONE_RESEND_SECONDS - int((now - recent[0].created_at).total_seconds())
        if wait > 0:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Please wait {wait} seconds before asking for another code.",
                headers={"Retry-After": str(wait)},
            )
    if len(recent) >= manager_config.PHONE_CODES_PER_DAY:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"This number has reached the limit of {manager_config.PHONE_CODES_PER_DAY} codes per day. Please try again tomorrow or sign in with email.",
        )
    db.add(models.PhoneOtpRequest(mobile=payload.mobile, ip=_client_ip(request)))
    db.commit()
    return {"status": "ok", "retry_after": manager_config.PHONE_RESEND_SECONDS}


@app.post("/auth/phone/verify", response_model=schemas.PhoneAuthResult)
def phone_verify(payload: schemas.PhoneVerifyRequest, db: Session = Depends(get_db)):
    try:
        mobile = phone_auth.verify_phone_token(payload.id_token)
    except phone_auth.PhoneTokenError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc))

    owner = _phone_users(db, mobile).filter(models.User.mobile_verified == True).first()  # noqa: E712
    if owner is not None:
        _reject_staff(owner)
        _resync_role(owner)
        db.commit()
        return schemas.PhoneAuthResult(status="signed_in", **_token_fields(owner))

    candidate = _link_candidate(db, mobile)
    if candidate is not None:
        # Same person, same account — but only after they also prove the account is theirs.
        _reject_staff(candidate)
        _generate_and_send_otp(candidate, db)
        return schemas.PhoneAuthResult(
            status="confirm_email", phone_proof=phone_auth.create_phone_proof(mobile), email_hint=_email_hint(candidate.email)
        )

    return schemas.PhoneAuthResult(status="new", phone_proof=phone_auth.create_phone_proof(mobile))


@app.post("/auth/phone/link", response_model=schemas.PhoneAuthResult)
def phone_link(payload: schemas.PhoneLinkRequest, db: Session = Depends(get_db)):
    """Second half of "confirm_email": the emailed code proves the account, the phone proof
    proves the number — then the number is linked and marked verified."""
    mobile = _read_proof(payload.phone_proof)
    candidate = _link_candidate(db, mobile)
    if candidate is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No account to link — please start again.")
    user = _check_email_otp(candidate, payload.otp, db)
    _mark_mobile_verified(db, user, mobile)
    _resync_role(user)
    db.commit()
    db.refresh(user)
    return schemas.PhoneAuthResult(status="signed_in", **_token_fields(user))


@app.post("/auth/phone/signup", response_model=schemas.PhoneAuthResult)
def phone_signup(payload: schemas.PhoneSignupRequest, db: Session = Depends(get_db)):
    """New customer who signed in with a phone number. Email is optional; if given it is
    verified with an emailed code before the account is created (it would otherwise be a
    way to claim someone else's address — or a manager's)."""
    mobile = _read_proof(payload.phone_proof)
    if payload.branch_code not in branches.BRANCHES_BY_CODE:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Please choose a valid branch.")
    if _mobile_taken(db, mobile):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This number already has an account — please sign in again.")

    if payload.email:
        email = payload.email.lower()
        if _is_staff_email(email):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This email address can't be used for a customer account.")
        user = db.query(models.User).filter(models.User.email == email).first()
        if user is not None and (user.email_verified or user.mobile_verified):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with this email already exists. Sign in with your email, or leave email empty.",
            )
        if user is None:
            user = models.User(username=_derive_unique_username(db, email), email=email, email_verified=False, role="customer")
            db.add(user)
        # Same staging as email signup: nothing becomes real until the email code is entered.
        user.pending_full_name = payload.full_name
        user.pending_age = payload.age
        user.pending_mobile = mobile
        user.pending_branch_code = payload.branch_code
        db.commit()
        db.refresh(user)
        _generate_and_send_otp(user, db)
        return schemas.PhoneAuthResult(status="verify_email", phone_proof=payload.phone_proof, email_hint=_email_hint(email))

    user = models.User(
        username=_derive_unique_username(db, payload.full_name),
        email=None,
        email_verified=False,
        full_name=payload.full_name,
        age=payload.age,
        branch_code=payload.branch_code,
        role="customer",
    )
    db.add(user)
    _mark_mobile_verified(db, user, mobile)
    db.commit()
    db.refresh(user)
    return schemas.PhoneAuthResult(status="signed_in", **_token_fields(user))


@app.get("/branches", response_model=list[schemas.BranchOut])
def list_branches():
    """Public: feeds the signup dropdown. Manager emails are not included."""
    return branches.BRANCHES


@app.get("/auth/me", response_model=schemas.UserOut)
def get_current_user_profile(current_user: models.User = Depends(auth.get_current_user)):
    return current_user


@app.patch("/auth/me/branch", response_model=schemas.BranchChangeResult)
def change_my_branch(
    payload: schemas.BranchChangeRequest,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    """A customer moves to another branch. Their loan and deposit applications belong to
    them (not to a branch), so the new branch manager sees them straight away and the old
    one no longer does. Kiosk call-back requests have no account, so they move only when
    they were left with the customer's *verified* mobile — an unverified number could be
    someone else's."""
    if current_user.role != "customer":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only customers choose a branch; a manager's branch comes from their email.",
        )
    if payload.branch_code not in branches.BRANCHES_BY_CODE:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Please choose a valid branch.")
    moved = 0
    if payload.branch_code != current_user.branch_code:
        current_user.previous_branch_code = current_user.branch_code
        current_user.branch_code = payload.branch_code
        current_user.branch_changed_at = datetime.utcnow()
        if current_user.mobile and current_user.mobile_verified:
            moved = (
                db.query(models.CallbackRequest)
                .filter(models.CallbackRequest.mobile == current_user.mobile)
                .update({models.CallbackRequest.branch_code: payload.branch_code}, synchronize_session=False)
            )
        db.commit()
        db.refresh(current_user)
    result = schemas.BranchChangeResult.model_validate(current_user)
    result.moved_callback_requests = moved
    return result


@app.post("/loan-applications", response_model=schemas.LoanApplicationOut, status_code=201)
def create_loan_application(
    payload: schemas.LoanApplicationCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    record = models.LoanApplication(user_id=current_user.id, **payload.model_dump())
    db.add(record)
    db.commit()
    db.refresh(record)
    return record


@app.get("/loan-applications", response_model=list[schemas.LoanApplicationOut])
def list_loan_applications(
    db: Session = Depends(get_db),
    _super_manager: models.User = Depends(auth.require_super_manager),
):
    # Unscoped list of every branch's applications, so super managers only.
    return db.query(models.LoanApplication).order_by(models.LoanApplication.created_at.desc()).all()


@app.post("/deposit-applications", response_model=schemas.DepositApplicationOut, status_code=201)
def create_deposit_application(
    payload: schemas.DepositApplicationCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    record = models.DepositApplication(user_id=current_user.id, **payload.model_dump())
    db.add(record)
    db.commit()
    db.refresh(record)
    return record


@app.get("/deposit-applications", response_model=list[schemas.DepositApplicationOut])
def list_deposit_applications(
    db: Session = Depends(get_db),
    _super_manager: models.User = Depends(auth.require_super_manager),
):
    # Unscoped list of every branch's applications, so super managers only.
    return db.query(models.DepositApplication).order_by(models.DepositApplication.created_at.desc()).all()


@app.get("/manager/customers", response_model=list[schemas.CustomerSummary])
def list_customers(
    db: Session = Depends(get_db),
    manager: models.User = Depends(auth.require_manager),
):
    """Registered customers, not just ones with applications — each includes
    their loan/deposit applications (empty lists if they haven't applied for anything).

    A branch manager only ever gets their own branch's customers; this filter is
    the real access control. A super manager gets every branch (plus customers
    with no branch), and the dashboard filters by branch in the browser."""
    query = db.query(models.User).filter(models.User.role == "customer")
    if manager.role != "super_manager":
        if manager.branch_code is None:
            return []
        query = query.filter(models.User.branch_code == manager.branch_code)
    return query.order_by(models.User.username).all()


def _visible_customer(db: Session, manager: models.User, customer_id: int) -> models.User:
    """A customer this manager may see — same rule as /manager/customers. Others are a 404,
    so a branch manager can't even learn that another branch's customer exists."""
    customer = db.query(models.User).filter(models.User.id == customer_id, models.User.role == "customer").first()
    if customer is None or (manager.role != "super_manager" and customer.branch_code != manager.branch_code):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Customer not found.")
    return customer


@app.get("/manager/customers/{customer_id}/contacts", response_model=list[schemas.CustomerContactOut])
def list_customer_contacts(
    customer_id: int,
    db: Session = Depends(get_db),
    manager: models.User = Depends(auth.require_manager),
):
    """The call history, newest first — including calls logged at a previous branch."""
    return _visible_customer(db, manager, customer_id).contacts


@app.post("/manager/customers/{customer_id}/contacts", response_model=schemas.CustomerContactOut, status_code=201)
def add_customer_contact(
    customer_id: int,
    payload: schemas.CustomerContactCreate,
    db: Session = Depends(get_db),
    manager: models.User = Depends(auth.require_manager),
):
    customer = _visible_customer(db, manager, customer_id)
    note = (payload.note or "").strip() or None
    entry = models.CustomerContact(
        customer_id=customer.id,
        manager_id=manager.id,
        outcome=payload.outcome,
        note=note,
        branch_code=customer.branch_code,
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)
    return entry


# ---------------------------------------------------------------------------
# Kiosk call-back requests (no sign-in) — see docs/kiosk.md
# ---------------------------------------------------------------------------

CALLBACKS_PER_MOBILE_PER_DAY = 3
# Generous on purpose: every request from a kiosk shares that machine's IP.
CALLBACKS_PER_IP_PER_HOUR = 60
_callback_hits_by_ip: dict[str, deque] = defaultdict(deque)


def _client_ip(request: Request) -> str:
    # Render sits behind a proxy; the original client is the first X-Forwarded-For entry.
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _ip_over_limit(ip: str) -> bool:
    """In-memory sliding window. Resets when the server restarts, which is fine
    for a demo-scale abuse guard (a real deployment would use Redis or similar)."""
    now = time.monotonic()
    hits = _callback_hits_by_ip[ip]
    while hits and now - hits[0] > 3600:
        hits.popleft()
    if len(hits) >= CALLBACKS_PER_IP_PER_HOUR:
        return True
    hits.append(now)
    return False


@app.post("/callback-requests", status_code=status.HTTP_201_CREATED)
def create_callback_request(payload: schemas.CallbackRequestCreate, request: Request, db: Session = Depends(get_db)):
    # Honeypot filled in: pretend it worked so bots learn nothing, store nothing.
    if payload.website:
        return {"status": "received"}
    if not payload.consent:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Please agree to be contacted.")
    if payload.branch_code not in branches.BRANCHES_BY_CODE:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unknown branch.")
    if _ip_over_limit(_client_ip(request)):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many requests right now. Please try again later.")
    since = datetime.utcnow() - timedelta(days=1)
    recent = (
        db.query(models.CallbackRequest)
        .filter(models.CallbackRequest.mobile == payload.mobile, models.CallbackRequest.created_at >= since)
        .count()
    )
    if recent >= CALLBACKS_PER_MOBILE_PER_DAY:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="We already have your request for this number. Our team will call you soon.",
        )
    record = models.CallbackRequest(
        full_name=payload.full_name.strip(),
        mobile=payload.mobile,
        interest_type=payload.interest_type,
        interest_ref=payload.interest_ref,
        interest_label=payload.interest_label,
        amount=payload.amount,
        branch_code=payload.branch_code,
        source="kiosk",
        consent=True,
        status="new",
    )
    db.add(record)
    db.commit()
    return {"status": "received"}


def _visible_callbacks(db: Session, manager: models.User):
    """Same scoping rule as /manager/customers: a branch manager only ever sees
    their own branch; a super manager sees every branch."""
    query = db.query(models.CallbackRequest)
    if manager.role != "super_manager":
        if manager.branch_code is None:
            return query.filter(false())
        query = query.filter(models.CallbackRequest.branch_code == manager.branch_code)
    return query


@app.get("/manager/callback-requests", response_model=list[schemas.CallbackRequestOut])
def list_callback_requests(
    status_filter: str | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    manager: models.User = Depends(auth.require_manager),
):
    query = _visible_callbacks(db, manager)
    if status_filter in ("new", "contacted"):
        query = query.filter(models.CallbackRequest.status == status_filter)
    return query.order_by(models.CallbackRequest.created_at.desc()).all()


@app.patch("/manager/callback-requests/{request_id}", response_model=schemas.CallbackRequestOut)
def update_callback_request(
    request_id: int,
    payload: schemas.CallbackStatusUpdate,
    db: Session = Depends(get_db),
    manager: models.User = Depends(auth.require_manager),
):
    record = _visible_callbacks(db, manager).filter(models.CallbackRequest.id == request_id).first()
    # 404 (not 403) for other branches' requests, so their existence isn't revealed.
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Request not found.")
    record.status = payload.status
    if payload.status == "contacted":
        record.contacted_at = datetime.utcnow()
        record.contacted_by_id = manager.id
    else:
        record.contacted_at = None
        record.contacted_by_id = None
    db.commit()
    db.refresh(record)
    return record
