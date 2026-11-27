import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AccountPage } from './auth/account-page/account-page';
import { AuthService } from './auth/auth.service';
import { ThankYouDialog } from './shared/thank-you/thank-you-dialog';
import { ThemeService } from './shared/theme.service';

@Component({
  imports: [RouterOutlet, AccountPage, ThankYouDialog],
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  private auth = inject(AuthService);
  private router = inject(Router);
  readonly theme = inject(ThemeService);
  verifyingSession = this.auth.verifying;

  private url = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map((e) => (e as NavigationEnd).urlAfterRedirects)
    ),
    { initialValue: window.location.pathname }
  );

  /** The kiosk is full-screen and login-free: no site header, no sign-in panel, no session wait. */
  isKiosk = computed(() => isKioskUrl(this.url()));
  /** Customer pages use the dark "futuristic" theme; the manager dashboard stays light for its tables. */
  isManagerPage = computed(() => this.url().startsWith('/manager'));
  /** Dark theme only where the visitor chose it, and never on the manager dashboard. */
  useDark = computed(() => !this.isManagerPage() && this.theme.isDark());
  /** The photo banner is shown on the customer home page only. */
  isHome = computed(() => this.url().split(/[?#]/)[0] === '/');
}

function isKioskUrl(url: string): boolean {
  return url === '/kiosk' || url.startsWith('/kiosk/') || url.startsWith('/kiosk?');
}
