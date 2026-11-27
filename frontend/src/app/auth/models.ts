export type UserRole = 'customer' | 'manager' | 'super_manager';

export interface AuthUser {
  username: string;
  role: UserRole;
  /** Customer: their chosen branch. Manager: the branch they manage. Super manager: null. */
  branchCode: number | null;
  branchName: string | null;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
  role: UserRole;
  username: string;
  branch_code: number | null;
  branch_name: string | null;
}

export interface UserOut {
  id: number;
  username: string;
  full_name: string | null;
  age: number | null;
  mobile: string | null;
  email: string | null;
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

export interface SignupPayload {
  full_name: string;
  age: number;
  mobile: string;
  email: string;
  branch_code: number;
}

/** Backend reply to the phone sign-in steps (see /auth/phone/* in backend/main.py). */
export interface PhoneAuthResult {
  /** signed_in: token fields set · confirm_email: number is on an existing email account, a code was
   *  emailed to email_hint · new: show phone signup · verify_email: signup email needs its code. */
  status: 'signed_in' | 'confirm_email' | 'new' | 'verify_email';
  phone_proof: string | null;
  email_hint: string | null;
  access_token: string | null;
  role: UserRole | null;
  username: string | null;
  branch_code: number | null;
  branch_name: string | null;
}

export interface PhoneSignupPayload {
  phone_proof: string;
  full_name: string;
  age: number;
  branch_code: number;
  email: string | null;
}
