from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    full_name: str | None
    age: int | None
    mobile: str | None
    email: str | None
    role: str
    branch_code: int | None
    branch_name: str | None
    mobile_verified: bool = False
    previous_branch_name: str | None = None
    branch_changed_at: datetime | None = None


class BranchChangeRequest(BaseModel):
    branch_code: int


class BranchChangeResult(UserOut):
    # Kiosk call-back requests that moved with the customer (matched on their verified mobile).
    moved_callback_requests: int = 0


class BranchOut(BaseModel):
    """Public branch info for the signup dropdown — deliberately no manager email."""

    model_config = ConfigDict(from_attributes=True)

    code: int
    name: str
    lat: float
    lng: float
    approx: bool


class SignupRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    age: int = Field(ge=1, le=120)
    mobile: str = Field(pattern=r"^[6-9]\d{9}$")
    email: EmailStr
    branch_code: int


class RequestOtpRequest(BaseModel):
    email: EmailStr


class VerifyOtpRequest(BaseModel):
    email: EmailStr
    otp: str = Field(pattern=r"^\d{6}$")
    # Set when this email code finishes a phone signup: marks the mobile verified too.
    phone_proof: str | None = None


class PhoneStartRequest(BaseModel):
    mobile: str = Field(pattern=r"^[6-9]\d{9}$")


class PhoneVerifyRequest(BaseModel):
    id_token: str = Field(min_length=10, max_length=4096)


class PhoneLinkRequest(BaseModel):
    phone_proof: str
    otp: str = Field(pattern=r"^\d{6}$")


class PhoneSignupRequest(BaseModel):
    phone_proof: str
    full_name: str = Field(min_length=2, max_length=120)
    age: int = Field(ge=1, le=120)
    branch_code: int
    email: EmailStr | None = None


class PhoneAuthResult(BaseModel):
    """status: "signed_in" (token fields set) | "confirm_email" (number is on an existing
    email account: a code was emailed to email_hint) | "new" (show signup) |
    "verify_email" (signup with email: a code was emailed)."""

    status: str
    phone_proof: str | None = None
    email_hint: str | None = None
    access_token: str | None = None
    token_type: str = "bearer"
    role: str | None = None
    username: str | None = None
    branch_code: int | None = None
    branch_name: str | None = None


class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"
    role: str
    username: str
    branch_code: int | None = None
    branch_name: str | None = None


class LoanApplicationCreate(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    mobile: str = Field(pattern=r"^[6-9]\d{9}$")
    email: EmailStr | None = None
    loan_type: str
    amount: float = Field(gt=0)
    tenure_months: int = Field(gt=0, le=360)
    purpose: str | None = None
    address: str | None = None


class LoanApplicationOut(LoanApplicationCreate):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    created_at: datetime


class DepositApplicationCreate(BaseModel):
    scheme_id: str
    scheme_name: str
    customer_type: str
    amount: float = Field(gt=0)
    tenure_days: int = Field(gt=0)
    projected_value: float = Field(gt=0)


class DepositApplicationOut(DepositApplicationCreate):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    created_at: datetime


class CustomerLoanApplicationSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    loan_type: str
    amount: float
    tenure_months: int
    purpose: str | None
    created_at: datetime


class CustomerDepositApplicationSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    scheme_name: str
    customer_type: str
    amount: float
    tenure_days: int
    projected_value: float
    created_at: datetime


class CustomerSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    full_name: str | None
    age: int | None
    mobile: str | None
    email: str | None
    branch_code: int | None
    branch_name: str | None
    loan_applications: list[CustomerLoanApplicationSummary]
    deposit_applications: list[CustomerDepositApplicationSummary]
    previous_branch_name: str | None = None
    branch_changed_at: datetime | None = None
    contact_count: int = 0
    last_contacted_at: datetime | None = None
    last_contact_outcome: str | None = None


class CallbackRequestCreate(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    mobile: str = Field(pattern=r"^[6-9]\d{9}$")
    interest_type: Literal["deposit", "loan", "general"]
    interest_ref: str | None = Field(default=None, max_length=50)
    interest_label: str | None = Field(default=None, max_length=120)
    amount: float | None = Field(default=None, gt=0, le=1_000_000_000)
    branch_code: int
    consent: bool
    # Honeypot: hidden from people on the kiosk, filled in by naive bots.
    website: str | None = None


class CallbackRequestOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    full_name: str
    mobile: str
    interest_type: str
    interest_ref: str | None
    interest_label: str | None
    amount: float | None
    branch_code: int
    branch_name: str | None
    source: str
    status: str
    created_at: datetime
    contacted_at: datetime | None
    contacted_by_username: str | None


class CallbackStatusUpdate(BaseModel):
    status: Literal["new", "contacted"]


ContactOutcome = Literal["spoke", "no_answer", "call_back", "will_visit", "completed", "not_interested"]


class CustomerContactCreate(BaseModel):
    outcome: ContactOutcome
    note: str | None = Field(default=None, max_length=1000)


class CustomerContactOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    outcome: str
    note: str | None
    created_at: datetime
    manager_username: str | None
    branch_code: int | None
    branch_name: str | None

