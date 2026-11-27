"""Sign-in (email OTP + Firebase phone OTP) and role assignment configuration.

Fill in the Brevo values below before login will work — see
docs/auth-and-manager.md for how to get them.

Roles are decided from the email at every sign-in (no DB edits needed):
- SUPER_MANAGER_EMAILS below -> "super_manager" (sees every branch's customers)
- a branch email in branches.py -> "manager" of that branch only
- anyone else -> "customer"
"""

import os

# From https://app.brevo.com -> SMTP & API -> API Keys -> "Generate a new API key".
# Set it as the BREVO_API_KEY environment variable (never commit the key).
BREVO_API_KEY = os.environ.get("BREVO_API_KEY", "")

# The sender address OTP emails appear to come from. Must be a "verified
# sender" in your Brevo account (Senders, Domains & Dedicated IPs -> Senders ->
# Add a sender -> verify via the confirmation link Brevo emails to that
# address) — Brevo rejects sending from an address it hasn't verified.
FROM_EMAIL = "saranravali@gmail.com"
FROM_NAME = "DCCB-VZM BankApp"

# Firebase project used for phone (SMS) sign-in. Public, not a secret: the backend only
# uses it to check that phone sign-in tokens were issued for this project.
FIREBASE_PROJECT_ID = os.environ.get("FIREBASE_PROJECT_ID", "dccb-vzm-bank")

# Phone sign-in limits per mobile number (SMS costs money, unlike email).
PHONE_RESEND_SECONDS = 60
PHONE_CODES_PER_DAY = 5

# Every address here becomes a super manager the next time they sign in.
# Lowercase only — sign-in emails are lowercased before comparing.
SUPER_MANAGER_EMAILS = {
    "saranravali@gmail.com",
    "nivineeru228@gmail.com",
    "vzmco201@dccbvzm.org",
}
