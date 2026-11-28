import { Component, ElementRef, HostListener, effect, inject, viewChild } from '@angular/core';
import { AuthService } from '../../auth/auth.service';
import { ThankYouService } from './thank-you.service';

/** The popup itself; rendered once in the app shell, opened through ThankYouService. */
@Component({
  selector: 'app-thank-you-dialog',
  standalone: true,
  template: `
    @if (thankYou.current(); as d) {
      <div class="backdrop" (click)="thankYou.close()">
        <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="thanks-title" (click)="$event.stopPropagation()">
          <div class="dialog__icon" aria-hidden="true">✓</div>
          <h2 id="thanks-title">Thank you{{ firstName() ? ', ' + firstName() : '' }}!</h2>
          <p class="dialog__te">ధన్యవాదాలు!</p>
          <p>
            Your {{ d.kind === 'loan' ? 'loan' : 'deposit' }} application for <strong>{{ d.product }}</strong> has been received.
          </p>
          <p class="dialog__callback">
            📞 You will get a call back from our {{ branchName() ? branchName() + ' branch' : 'team' }} soon to take it forward.
          </p>
          <p class="dialog__ref">Reference number: <strong>#{{ d.reference }}</strong></p>
          <button #closeBtn type="button" class="dialog__btn" (click)="thankYou.close()">OK</button>
        </div>
      </div>
    }
  `,
  styleUrl: './thank-you-dialog.scss',
})
export class ThankYouDialog {
  readonly thankYou = inject(ThankYouService);
  private auth = inject(AuthService);
  private closeBtn = viewChild<ElementRef<HTMLButtonElement>>('closeBtn');

  constructor() {
    // Move keyboard focus to OK when the popup opens.
    effect(() => this.closeBtn()?.nativeElement.focus());
  }

  firstName(): string | null {
    return this.auth.currentUser()?.displayName ?? null;
  }

  branchName(): string | null {
    return this.auth.currentUser()?.branchName ?? null;
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.thankYou.current()) this.thankYou.close();
  }
}
