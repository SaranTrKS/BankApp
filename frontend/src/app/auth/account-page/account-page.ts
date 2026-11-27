import { NgTemplateOutlet } from '@angular/common';
import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { BranchService } from '../../branches/branch.service';
import { distanceKm, googleMapsUrl } from '../../branches/distance';
import { Branch, LatLng } from '../../branches/models';
import { AuthService, isManagerRole } from '../auth.service';
import { PhoneAuthResult, UserRole } from '../models';
import { PhoneAuthService } from '../phone-auth.service';

const ROLE_LABELS: Record<UserRole, string> = {
  customer: 'customer',
  manager: 'branch manager',
  super_manager: 'super manager',
};

const BRANCH_REQUIRED = 'Choose your branch.';

type Step = 'start' | 'signup' | 'otp' | 'phone-otp' | 'link' | 'phone-signup';

/** "98765 43210", "+91 98765-43210", "09876543210" -> "9876543210"; null if not an Indian mobile. */
export function parseIndianMobile(input: string): string | null {
  let digits = input.replace(/[\s\-()]/g, '');
  if (digits.startsWith('+91')) digits = digits.slice(3);
  else if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

interface BranchOption {
  branch: Branch;
  /** null when the visitor's location isn't available. */
  km: number | null;
}

@Component({
  selector: 'app-account-page',
  standalone: true,
  imports: [FormsModule, NgTemplateOutlet],
  templateUrl: './account-page.html',
  styleUrl: './account-page.scss',
})
export class AccountPage implements OnDestroy {
  private auth = inject(AuthService);
  private phoneAuth = inject(PhoneAuthService);
  private branchService = inject(BranchService);
  private router = inject(Router);

  isOpen = signal(false);
  errorMessage = signal<string | null>(null);
  submitting = signal(false);

  step = signal<Step>('start');
  /** What the visitor typed in the first box: an email or a mobile number. */
  identifier = signal('');
  email = signal('');
  otp = signal('');

  // Phone sign-in state.
  mobile = signal('');
  phoneProof = signal<string | null>(null);
  emailHint = signal<string | null>(null);
  resendIn = signal(0);
  private resendTimer?: ReturnType<typeof setInterval>;
  formattedMobile = computed(() => `${this.mobile().slice(0, 5)} ${this.mobile().slice(5)}`);

  signupFullName = signal('');
  signupAge = signal('');
  signupMobile = signal('');
  signupBranchCode = signal<number | null>(null);
  signupEmail = signal('');

  branches = signal<Branch[]>([]);
  branchesError = signal(false);
  // The visitor's location never leaves the browser — it's only used to sort the dropdown.
  location = signal<LatLng | null>(null);
  locationState = signal<'idle' | 'locating' | 'found' | 'unavailable'>('idle');

  /** Nearest first when we know where the visitor is, otherwise in branch-code order. */
  branchOptions = computed<BranchOption[]>(() => {
    const here = this.location();
    const options = this.branches().map((branch) => ({ branch, km: here ? distanceKm(here, branch) : null }));
    return here ? options.sort((a, b) => a.km! - b.km!) : options;
  });
  selectedBranch = computed(() => this.branches().find((b) => b.code === this.signupBranchCode()) ?? null);

  changingBranch = signal(false);
  branchMessage = signal<string | null>(null);

  currentUser = this.auth.currentUser;
  isLoggedIn = this.auth.isLoggedIn;
  isManager = this.auth.isManager;

  toggle(): void {
    this.isOpen.update((v) => !v);
  }

  /** First step: route to email or phone sign-in depending on what was typed. */
  continueWithIdentifier(): void {
    const raw = this.identifier().trim();
    const mobile = parseIndianMobile(raw);
    if (mobile) {
      this.mobile.set(mobile);
      this.sendPhoneCode();
    } else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
      this.continueWithEmail(raw.toLowerCase());
    } else {
      this.errorMessage.set('Enter your email address or a 10-digit Indian mobile number.');
    }
  }

  private continueWithEmail(value: string): void {
    this.email.set(value);
    this.errorMessage.set(null);
    this.submitting.set(true);
    this.auth.requestOtp(value).subscribe({
      next: () => {
        this.submitting.set(false);
        this.step.set('otp');
      },
      error: (err) => {
        this.submitting.set(false);
        if (err?.status === 404) {
          this.step.set('signup');
          this.prepareBranchPicker();
        } else {
          this.errorMessage.set(this.extractErrorMessage(err));
        }
      },
    });
  }

  /** Backend checks the limits (60 s between codes, 5 a day, staff use email), then Firebase texts the code. */
  private sendPhoneCode(): void {
    this.errorMessage.set(null);
    this.submitting.set(true);
    this.auth.phoneStart(this.mobile()).subscribe({
      next: async (res) => {
        try {
          await this.phoneAuth.sendCode(this.mobile());
          this.otp.set('');
          this.step.set('phone-otp');
          this.startResendCountdown(res.retry_after);
        } catch (e) {
          this.errorMessage.set((e as Error).message);
        } finally {
          this.submitting.set(false);
        }
      },
      error: (err) => {
        this.submitting.set(false);
        const wait = Number(err?.headers?.get?.('Retry-After'));
        if (err?.status === 429 && wait > 0 && this.step() === 'phone-otp') this.startResendCountdown(wait);
        this.errorMessage.set(this.extractErrorMessage(err));
      },
    });
  }

  resendPhoneCode(): void {
    if (this.resendIn() > 0) return;
    this.sendPhoneCode();
  }

  async verifyPhoneCode(): Promise<void> {
    const code = this.otp().trim();
    if (!/^\d{6}$/.test(code)) {
      this.errorMessage.set('Enter the 6-digit code from the SMS.');
      return;
    }
    this.errorMessage.set(null);
    this.submitting.set(true);
    let idToken: string;
    try {
      idToken = await this.phoneAuth.confirmCode(code);
    } catch (e) {
      this.submitting.set(false);
      this.errorMessage.set((e as Error).message);
      return;
    }
    this.auth.phoneVerify(idToken).subscribe({
      next: (res) => this.handlePhoneResult(res),
      error: (err) => this.fail(err),
    });
  }

  /** The number is on an existing email account: the emailed code proves the account is theirs. */
  linkPhone(): void {
    const code = this.otp().trim();
    if (!/^\d{6}$/.test(code)) {
      this.errorMessage.set('Enter the 6-digit code sent to your email.');
      return;
    }
    this.errorMessage.set(null);
    this.submitting.set(true);
    this.auth.phoneLink(this.phoneProof()!, code).subscribe({
      next: (res) => this.handlePhoneResult(res),
      error: (err) => this.fail(err),
    });
  }

  submitPhoneSignup(): void {
    const fullName = this.signupFullName().trim();
    const age = Number(this.signupAge());
    const email = this.signupEmail().trim().toLowerCase();
    if (fullName.length < 2) {
      this.errorMessage.set('Enter your full name (min 2 characters).');
      return;
    }
    if (!Number.isInteger(age) || age < 1 || age > 120) {
      this.errorMessage.set('Enter a valid age (1-120).');
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      this.errorMessage.set('Enter a valid email address, or leave it empty.');
      return;
    }
    const branchCode = this.signupBranchCode();
    if (branchCode === null) {
      this.errorMessage.set(BRANCH_REQUIRED);
      return;
    }
    this.errorMessage.set(null);
    this.submitting.set(true);
    this.auth
      .phoneSignup({ phone_proof: this.phoneProof()!, full_name: fullName, age, branch_code: branchCode, email: email || null })
      .subscribe({
        next: (res) => {
          if (res.status === 'verify_email') this.email.set(email);
          this.handlePhoneResult(res);
        },
        error: (err) => this.fail(err),
      });
  }

  private handlePhoneResult(res: PhoneAuthResult): void {
    this.submitting.set(false);
    this.otp.set('');
    if (res.phone_proof) this.phoneProof.set(res.phone_proof);
    switch (res.status) {
      case 'signed_in':
        this.finishSignIn(res.role);
        break;
      case 'confirm_email':
        this.emailHint.set(res.email_hint);
        this.step.set('link');
        break;
      case 'new':
        this.step.set('phone-signup');
        this.prepareBranchPicker();
        break;
      case 'verify_email':
        // Same email-code screen as email signup; verifyOtp() sends the phone proof along.
        this.step.set('otp');
        break;
    }
  }

  private finishSignIn(role: UserRole | null): void {
    this.isOpen.set(false);
    this.resetFlow();
    this.router.navigateByUrl(isManagerRole(role ?? undefined) ? '/manager' : '/');
  }

  private fail(err: { status?: number; error?: { detail?: string } }): void {
    this.submitting.set(false);
    this.errorMessage.set(this.extractErrorMessage(err));
  }

  private startResendCountdown(seconds: number): void {
    clearInterval(this.resendTimer);
    this.resendIn.set(seconds);
    this.resendTimer = setInterval(() => {
      this.resendIn.update((s) => Math.max(0, s - 1));
      if (this.resendIn() === 0) clearInterval(this.resendTimer);
    }, 1000);
  }

  ngOnDestroy(): void {
    clearInterval(this.resendTimer);
  }

  submitSignup(): void {
    const fullName = this.signupFullName().trim();
    const age = Number(this.signupAge());
    const mobile = this.signupMobile().trim();

    if (fullName.length < 2) {
      this.errorMessage.set('Enter your full name (min 2 characters).');
      return;
    }
    if (!Number.isInteger(age) || age < 1 || age > 120) {
      this.errorMessage.set('Enter a valid age (1-120).');
      return;
    }
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      this.errorMessage.set('Enter a valid 10-digit Indian mobile number (starts with 6-9).');
      return;
    }
    const branchCode = this.signupBranchCode();
    if (branchCode === null) {
      this.errorMessage.set(BRANCH_REQUIRED);
      return;
    }

    this.errorMessage.set(null);
    this.submitting.set(true);
    this.auth.signup({ full_name: fullName, age, mobile, email: this.email(), branch_code: branchCode }).subscribe({
      next: () => {
        this.submitting.set(false);
        this.step.set('otp');
      },
      error: (err) => {
        this.submitting.set(false);
        this.errorMessage.set(this.extractErrorMessage(err));
        if (err?.status === 400 && /email already exists/i.test(err?.error?.detail ?? '')) this.step.set('start');
      },
    });
  }

  verifyOtp(): void {
    const code = this.otp().trim();
    if (!/^\d{6}$/.test(code)) {
      this.errorMessage.set('Enter the 6-digit code sent to your email.');
      return;
    }
    this.errorMessage.set(null);
    this.submitting.set(true);
    this.auth.verifyOtp(this.email(), code, this.phoneProof()).subscribe({
      next: (res) => {
        this.submitting.set(false);
        this.finishSignIn(res.role);
      },
      error: (err) => {
        this.submitting.set(false);
        this.errorMessage.set(this.extractErrorMessage(err));
      },
    });
  }

  startBranchChange(): void {
    this.errorMessage.set(null);
    this.branchMessage.set(null);
    this.signupBranchCode.set(this.currentUser()?.branchCode ?? null);
    this.changingBranch.set(true);
    this.prepareBranchPicker();
  }

  cancelBranchChange(): void {
    this.changingBranch.set(false);
    this.errorMessage.set(null);
  }

  saveBranch(): void {
    const code = this.signupBranchCode();
    if (code === null) {
      this.errorMessage.set(BRANCH_REQUIRED);
      return;
    }
    if (code === this.currentUser()?.branchCode) {
      this.changingBranch.set(false);
      return;
    }
    this.errorMessage.set(null);
    this.submitting.set(true);
    this.auth.changeBranch(code).subscribe({
      next: (res) => {
        this.submitting.set(false);
        this.changingBranch.set(false);
        const queries = res.moved_callback_requests
          ? ` ${res.moved_callback_requests} earlier ${res.moved_callback_requests === 1 ? 'query' : 'queries'} moved too.`
          : '';
        this.branchMessage.set(`Your branch is now ${res.branch_name} (${res.branch_code}). Its manager can see your applications.${queries}`);
      },
      error: (err) => this.fail(err),
    });
  }

  startOver(): void {
    this.errorMessage.set(null);
    this.resetFlow();
  }

  private resetFlow(): void {
    this.step.set('start');
    this.identifier.set('');
    this.email.set('');
    this.otp.set('');
    this.mobile.set('');
    this.phoneProof.set(null);
    this.emailHint.set(null);
    this.signupEmail.set('');
    this.resendIn.set(0);
    clearInterval(this.resendTimer);
    this.signupFullName.set('');
    this.signupAge.set('');
    this.signupMobile.set('');
    this.signupBranchCode.set(null);
  }

  selectBranch(code: number): void {
    this.signupBranchCode.set(code);
    if (this.errorMessage() === BRANCH_REQUIRED) this.errorMessage.set(null);
  }

  roleLabel(role: UserRole | undefined): string {
    return role ? ROLE_LABELS[role] : '';
  }

  branchLabel(option: BranchOption): string {
    const base = `${option.branch.name} (${option.branch.code})`;
    return option.km === null ? base : `${base} — ~${formatKm(option.km)}`;
  }

  mapUrl(branch: Branch): string {
    return googleMapsUrl(branch);
  }

  private prepareBranchPicker(): void {
    if (!this.branches().length) {
      this.branchesError.set(false);
      this.branchService.getBranches().subscribe({
        next: (list) => this.branches.set(list),
        error: () => this.branchesError.set(true),
      });
    }
    if (this.locationState() !== 'idle') return;
    if (!('geolocation' in navigator)) {
      this.locationState.set('unavailable');
      return;
    }
    this.locationState.set('locating');
    // Blocked, slow or failed lookups all fall back to the unsorted list; signup never waits on this.
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        this.location.set({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        this.locationState.set('found');
      },
      () => this.locationState.set('unavailable'),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 10 * 60 * 1000 }
    );
  }

  private extractErrorMessage(err: { status?: number; error?: { detail?: string } }): string {
    if (err?.status === 0) {
      return 'Could not reach the server. Is the backend running?';
    }
    return err?.error?.detail || 'Something went wrong. Please try again.';
  }

  logout(): void {
    this.auth.logout();
    this.changingBranch.set(false);
    this.branchMessage.set(null);
    this.resetFlow();
  }
}

function formatKm(km: number): string {
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}
