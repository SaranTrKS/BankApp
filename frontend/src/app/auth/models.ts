export type UserRole = 'customer' | 'manager' | 'super_manager';

export interface AuthUser {
  username: string;
  /** How the site addresses the person: their first name (falls back to username for staff). */
  displayName: string;
  role: UserRole;
  mobile: string | null;
  mobileVerified: boolean;
  email: string | null;
  emailVerified: boolean;
  /** An email being added, waiting for its code. */
  pendingEmail: string | null;
  /** Customer: their chosen branch. Manager: the branch they manage. Super manager: null. */
  branchCode: number | null;
  branchName: string | null;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
  role: UserRole;
  username: string;
  display_name: string | null;
  branch_code: number | null;
  branch_name: string | null;
}

export interface UserOut {
  id: number;
  username: string;
  full_name: string | null;
  first_name: string | null;
  last_name: string | null;
  display_name: string | null;
  age: number | null;
  mobile: string | null;
  email: string | null;
  email_verified: boolean;
  pending_email: string | null;
  role: UserRole;
  branch_code: number | null;
  branch_name: string | null;
  mobile_verified: boolean;
  previous_branch_name: string | null;
  branch_changed_at: string | null;
}

export interface BranchChangeResult extends UserOut {
  /** Kiosk call-back requests that moved too (matched on the customer's verified mobile). */
  moved_callback_requests: number;
}

/** Backend reply to the phone sign-in steps (see /auth/phone/* in backend/main.py). */
export interface PhoneAuthResult {
  /** signed_in: token fields set · new: first sign-in, show the name/age/branch form. */
  status: 'signed_in' | 'new';
  phone_proof: string | null;
  display_name: string | null;
  access_token: string | null;
  role: UserRole | null;
  username: string | null;
  branch_code: number | null;
  branch_name: string | null;
}

export interface PhoneSignupPayload {
  phone_proof: string;
  first_name: string;
  last_name: string;
  age: number;
  branch_code: number;
}
