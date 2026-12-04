import { Injectable } from '@angular/core';
import type { Auth, ConfirmationResult, RecaptchaVerifier } from 'firebase/auth';
import { environment } from '../../environments/environment';

/** Lets automated tests use Firebase's test phone numbers without reCAPTCHA (dev builds only). */
const TEST_MODE_KEY = 'bankapp_firebase_test_mode';

type FirebaseAuthModule = typeof import('firebase/auth');

/**
 * Phone (SMS) sign-in through Firebase. Firebase sends the SMS and checks the code; we only
 * take the resulting ID token to our backend (/auth/phone/verify). Firebase is loaded on
 * first use, so the main site doesn't carry it, and its own session is signed out straight
 * away — our backend's JWT is the only session the app uses.
 */
@Injectable({ providedIn: 'root' })
export class PhoneAuthService {
  private loaded?: Promise<{ auth: Auth; fb: FirebaseAuthModule }>;
  private verifier?: RecaptchaVerifier;
  private confirmation?: ConfirmationResult;

  /**
   * Start loading Firebase and the invisible reCAPTCHA in the background (called when the
   * sign-in panel opens), so sending the code doesn't wait for them. Safe to call repeatedly.
   */
  prepare(): void {
    this.load()
      .then(({ auth, fb }) => {
        if (this.verifier) return;
        this.verifier = new fb.RecaptchaVerifier(auth, invisibleContainer(), { size: 'invisible' });
        return this.verifier.render();
      })
      .catch(() => this.resetVerifier()); // sendCode() will try again and report any error
  }

  /** Ask Firebase to text a code to +91 `mobile` (10 digits). */
  async sendCode(mobile: string): Promise<void> {
    const { auth, fb } = await this.load();
    this.confirmation = undefined;
    try {
      this.verifier ??= new fb.RecaptchaVerifier(auth, invisibleContainer(), { size: 'invisible' });
      this.confirmation = await fb.signInWithPhoneNumber(auth, `+91${mobile}`, this.verifier);
    } catch (err) {
      this.resetVerifier();
      throw new Error(friendlyFirebaseError(err));
    }
  }

  /** Check the 6-digit SMS code; returns a Firebase ID token for our backend. */
  async confirmCode(code: string): Promise<string> {
    if (!this.confirmation) throw new Error('Please ask for a new code.');
    const { auth, fb } = await this.load();
    try {
      const credential = await this.confirmation.confirm(code);
      const idToken = await credential.user.getIdToken();
      await fb.signOut(auth);
      return idToken;
    } catch (err) {
      throw new Error(friendlyFirebaseError(err));
    }
  }

  private load(): Promise<{ auth: Auth; fb: FirebaseAuthModule }> {
    this.loaded ??= (async () => {
      const [{ initializeApp, getApps }, fb] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
      const app = getApps()[0] ?? initializeApp(environment.firebase);
      const auth = fb.getAuth(app);
      auth.languageCode = 'en';
      if (!environment.production && safeGet(TEST_MODE_KEY) === '1') {
        auth.settings.appVerificationDisabledForTesting = true;
      }
      return { auth, fb };
    })();
    return this.loaded;
  }

  private resetVerifier(): void {
    try {
      this.verifier?.clear();
    } catch {
      // already cleared
    }
    this.verifier = undefined;
  }
}

function invisibleContainer(): HTMLElement {
  let el = document.getElementById('phone-recaptcha');
  if (!el) {
    el = document.createElement('div');
    el.id = 'phone-recaptcha';
    document.body.appendChild(el);
  }
  return el;
}

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function friendlyFirebaseError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/invalid-verification-code':
      return 'Incorrect code. Please check the SMS and try again.';
    case 'auth/code-expired':
      return 'This code has expired — please ask for a new one.';
    case 'auth/invalid-phone-number':
      return 'Enter a valid 10-digit Indian mobile number.';
    case 'auth/too-many-requests':
    case 'auth/quota-exceeded':
      return 'Too many attempts from this device. Please wait a while and try again.';
    case 'auth/captcha-check-failed':
      return 'Security check failed. Please refresh the page and try again.';
    case 'auth/network-request-failed':
      return 'Network problem — check your connection and try again.';
    case 'auth/operation-not-allowed':
    case 'auth/billing-not-enabled':
      return 'Mobile sign-in is not available right now. Please sign in with your email.';
    default:
      return 'Could not complete mobile sign-in. Please try again.';
  }
}
