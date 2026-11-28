import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, map, of, switchMap, tap } from 'rxjs';
import { environment } from '../../environments/environment';
import { AuthUser, BranchChangeResult, PhoneAuthResult, PhoneSignupPayload, TokenResponse, UserOut, UserRole } from './models';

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

  /** Bank staff only: emails a sign-in code (customers get a 403 telling them to use their mobile). */
  requestOtp(email: string): Observable<unknown> {
    return this.http.post(`${API_BASE}/auth/request-otp`, { email });
  }

  /** Bank staff only: verifies the emailed code and starts our session. */
  verifyOtp(email: string, otp: string): Observable<TokenResponse> {
    return this.http
      .post<TokenResponse>(`${API_BASE}/auth/verify-otp`, { email, otp })
      .pipe(switchMap((res) => this.startSession(res.access_token, res)));
  }

  /** Signed-in customer adds (or changes) their email: a code is sent to it. */
  addEmail(email: string): Observable<UserOut> {
    return this.http.post<UserOut>(`${API_BASE}/auth/me/email`, { email }).pipe(tap((user) => this.userSignal.set(toAuthUser(user))));
  }

  /** ...and confirms it with that code; only then is the email on the account. */
  verifyEmail(otp: string): Observable<UserOut> {
    return this.http.post<UserOut>(`${API_BASE}/auth/me/email/verify`, { otp }).pipe(tap((user) => this.userSignal.set(toAuthUser(user))));
  }

  /** Backend check before Firebase sends an SMS: 60-second resend wait, 5 codes/day, staff use email. */
  phoneStart(mobile: string): Observable<{ status: string; retry_after: number }> {
    return this.http.post<{ status: string; retry_after: number }>(`${API_BASE}/auth/phone/start`, { mobile });
  }

  /** Exchanges a Firebase phone ID token; signs in straight away when the number is already verified on an account. */
  phoneVerify(idToken: string): Observable<PhoneAuthResult> {
    return this.http.post<PhoneAuthResult>(`${API_BASE}/auth/phone/verify`, { id_token: idToken }).pipe(switchMap((res) => this.maybeStart(res)));
  }

  /** First sign-in of a new customer (first name, last name, age, branch) — signs in straight away. */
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
  return {
    username: user.username,
    displayName: user.display_name || user.first_name || user.username,
    role: user.role,
    mobile: user.mobile,
    mobileVerified: user.mobile_verified,
    email: user.email,
    emailVerified: user.email_verified,
    pendingEmail: user.pending_email,
    branchCode: user.branch_code,
    branchName: user.branch_name,
  };
}
