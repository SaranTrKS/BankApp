import { Component, output } from '@angular/core';
import { KIOSK_TEXT } from '../kiosk-text';

/** The "attract" screen shown while nobody is using the kiosk: one big button over the hero photo. */
@Component({
  selector: 'app-kiosk-welcome',
  standalone: true,
  template: `
    <button type="button" class="attract" (click)="start.emit()">
      <span class="attract__top">
        <img class="attract__logo" src="brand/dccb-logo.png" alt="DCCB Vizianagaram logo" width="150" height="150" />
        <span class="attract__brand">
          <span class="attract__bank">DCCB – VZM</span>
          <span class="attract__since">The Vizianagaram District Co-operative Central Bank · Since 1916</span>
        </span>
      </span>
      <span class="attract__bottom">
        <span class="attract__welcome">{{ t.welcome.en }} <span class="te">· {{ t.welcome.te }}</span></span>
        <span class="attract__tag">
          <span class="te">{{ t.tagline.te }}</span> · {{ t.tagline.en }}
        </span>
        <span class="attract__touch">
          <span class="pulse" aria-hidden="true"></span>
          {{ t.touchToBegin.en }}
          <span class="te">{{ t.touchToBegin.te }}</span>
        </span>
      </span>
    </button>
  `,
  styleUrl: './kiosk-welcome.scss',
})
export class KioskWelcome {
  start = output<void>();
  readonly t = KIOSK_TEXT;
}
