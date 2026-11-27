"""Phone sign-in via Firebase Phone Auth.

Firebase sends the SMS and checks the code in the browser, then hands the browser a
Firebase ID token. The backend never sees the SMS code: it verifies that ID token here
(Google's public certificates + our project ID — no service-account key needed) and reads
the verified phone number from it.

A verified number that doesn't yet belong to an account is carried to the next step
(signup, or linking to an existing email account) as a short-lived signed "phone proof",
so the browser can't swap in a different number later.
"""

from datetime import datetime, timedelta, timezone

from google.auth.transport import requests as google_requests
from google.oauth2 import id_token
from jose import JWTError, jwt

import auth
import manager_config

PHONE_PROOF_MINUTES = 15
_google_request = google_requests.Request()


class PhoneTokenError(Exception):
    pass


def to_local_mobile(e164: str) -> str:
    """'+919876543210' -> '9876543210'. Only Indian mobile numbers are accepted."""
    if not e164.startswith("+91") or len(e164) != 13 or not e164[3:].isdigit() or e164[3] not in "6789":
        raise PhoneTokenError("Only Indian mobile numbers (+91) can sign in.")
    return e164[3:]


def verify_phone_token(token: str) -> str:
    """Verify a Firebase ID token from a phone sign-in; return the 10-digit mobile.

    Tests replace this function (see the test server), so callers must look it up as
    `phone_auth.verify_phone_token` at call time rather than importing the name."""
    try:
        claims = id_token.verify_firebase_token(token, _google_request, audience=manager_config.FIREBASE_PROJECT_ID)
    except Exception as exc:  # expired, wrong project, bad signature, network...
        raise PhoneTokenError("Could not verify the phone sign-in. Please try again.") from exc
    if not claims or claims.get("firebase", {}).get("sign_in_provider") != "phone" or not claims.get("phone_number"):
        raise PhoneTokenError("This sign-in wasn't a phone number sign-in.")
    return to_local_mobile(claims["phone_number"])


def create_phone_proof(mobile: str) -> str:
    expire = datetime.now(timezone.utc) + timedelta(minutes=PHONE_PROOF_MINUTES)
    return jwt.encode({"typ": "phone_proof", "mobile": mobile, "exp": expire}, auth.SECRET_KEY, algorithm=auth.ALGORITHM)


def read_phone_proof(proof: str) -> str:
    try:
        payload = jwt.decode(proof, auth.SECRET_KEY, algorithms=[auth.ALGORITHM])
    except JWTError as exc:
        raise PhoneTokenError("Your phone verification has expired. Please verify your number again.") from exc
    if payload.get("typ") != "phone_proof" or not payload.get("mobile"):
        raise PhoneTokenError("Invalid phone verification.")
    return payload["mobile"]
