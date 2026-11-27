import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, map, of, switchMap, tap } from 'rxjs';
import { environment } from '../../environments/environment';
import { AuthUser, BranchChangeResult, PhoneAuthResult, PhoneSignupPayload, SignupPayload, TokenResponse, UserOut, UserRole } from './models';

const API_BASE = environment.apiBase;
const STORAGE_KEY = 'bankapp_token';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);

  private userSignal = signal<AuthUser | null>(null);
  private tokenSignal = signal<string | null>(localStorage.getItem(STORAGE_KEY));
  private verifyingSignal = signal<boolean>(this.tokenSignal() !== null);
  private readyPromise: Promise<void>;

  readonly currentUser = this.userSignal.asReadonly();
  readonly isLoggedIn = computed(() => this.userSignal() !== null);
  /** True for branch managers and super managers — both use the /manager page. */
  readonly isManager = computed(() => isManagerRole(this.userSignal()?.role));
  readonly isSuperManager = computed(() => this.userSignal()?.role === 'super_manager');
  readonly verifying = this.verifyingSignal.asReadonly();

  get token(): string | null {
    return this.tokenSignal();
  }

  constructor() {
    // A token restored from localStorage could be stale, expired, or from a browser profile
    // someone else used on this machine — it must be re-checked against the backend before
    // any manager/customer UI trusts it. Without this, a leftover token from a prior session
    // (that never explicitly logged out) would silently grant access on the next visit.
    //
    // The refresh call is deferred to a microtask (not fired directly here) because
    // authInterceptor calls inject(AuthService) to read the token, and doing that while this
    // constructor is still running trips Angular's circular-dependency guard (NG0200) — the
    // singleton isn't considered fully constructed until this constructor returns.
    this.readyPromise = this.tokenSignal() ? Promise.resolve().then(() => this.refreshProfile()) : Promise.resolve();
  }

  /** Resolves once any restored session has been verified against the backend (or immediately if there was none). */
  whenReady(): Promise<void> {
    return this.readyPromise;
  }

  private refreshProfile(): Promise<void> {
    return new Promise((resolve) => {
      this.http.get<UserOut>(`${API_BASE}/auth/me`).subscribe({
        next: (user) => {
          this.userSignal.set(toAuthUser(user));
          this.verifyingSignal.set(false);
          resolve();
        },
        error: () => {
          this.clearSession();
          this.verifyingSignal.set(false);
          resolve();
        },
      });
    });
  }

  /** Sends an OTP to an already-registered email. The caller should check for a 404 (not registered) to offer signup instead. */
  requestOtp(email: string): Observable<unknown> {
    return this.http.post(`${API_BASE}/auth/request-otp`, { email });
  }

  /** Creates a new account and sends it an OTP to verify. */
  signup(payload: SignupPayload): Observable<unknown> {
    return this.http.post(`${API_BASE}/auth/signup`, payload);
  }

  /** Verifies the emailed OTP and exchanges it for our own session. `phoneProof` finishes a phone signup that included an email. */
  verifyOtp(email: string, otp: string, phoneProof: string | null = null): Observable<TokenResponse> {
    return this.http
      .post<TokenResponse>(`${API_BASE}/auth/verify-otp`, { email, otp, phone_proof: phoneProof })
      .pipe(switchMap((res) => this.startSession(res.access_token, res)));
  }

  /** Backend check before Firebase sends an SMS: 60-second resend wait, 5 codes/day, staff use email. */
  phoneStart(mobile: string): Observable<{ status: string; retry_after: number }> {
    return this.http.post<{ status: string; retry_after: number }>(`${API_BASE}/auth/phone/start`, { mobile });
  }

  /** Exchanges a Firebase phone ID token; signs in straight away when the number is already verified on an account. */
  phoneVerify(idToken: string): Observable<PhoneAuthResult> {
    return this.http.post<PhoneAuthResult>(`${API_BASE}/auth/phone/verify`, { id_token: idToken }).pipe(switchMap((res) => this.maybeStart(res)));
  }

  /** Links a verified number to the existing email account it's on, using the code emailed to that account. */
  phoneLink(phoneProof: string, otp: string): Observable<PhoneAuthResult> {
    return this.http.post<PhoneAuthResult>(`${API_BASE}/auth/phone/link`, { phone_proof: phoneProof, otp }).pipe(switchMap((res) => this.maybeStart(res)));
  }

  /** New customer after phone verification. Signs in directly unless an email was given (then it needs its code). */
  phoneSignup(payload: PhoneSignupPayload): Observable<PhoneAuthResult> {
    return this.http.post<PhoneAuthResult>(`${API_BASE}/auth/phone/signup`, payload).pipe(switchMap((res) => this.maybeStart(res)));
  }

  private maybeStart(res: PhoneAuthResult): Observable<PhoneAuthResult> {
    return res.status === 'signed_in' && res.access_token ? this.startSession(res.access_token, res) : of(res);
  }

  /** Stores our JWT and loads the profile — the one way every sign-in path starts a session. */
  private startSession<T>(token: string, result: T): Observable<T> {
    this.tokenSignal.set(token);
    localStorage.setItem(STORAGE_KEY, token);
    return this.http.get<UserOut>(`${API_BASE}/auth/me`).pipe(
      tap((user) => this.userSignal.set(toAuthUser(user))),
      map(() => result)
    );
  }

  /** Customers only: move to another branch. Their applications move with them. */
  changeBranch(branchCode: number): Observable<BranchChangeResult> {
    return this.http
      .patch<BranchChangeResult>(`${API_BASE}/auth/me/branch`, { branch_code: branchCode })
      .pipe(tap((user) => this.userSignal.set(toAuthUser(user))));
  }

  logout(): void {
    this.clearSession();
  }

  private clearSession(): void {
    localStorage.removeItem(STORAGE_KEY);
    this.userSignal.set(null);
    this.tokenSignal.set(null);
  }
}

export function isManagerRole(role: UserRole | undefined): boolean {
  return role === 'manager' || role === 'super_manager';
}

function toAuthUser(user: UserOut): AuthUser {
  return { username: user.username, role: user.role, branchCode: user.branch_code, branchName: user.branch_name };
}
