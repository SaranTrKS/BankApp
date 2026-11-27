import { Injectable, signal } from '@angular/core';

export interface ThankYouDetails {
  kind: 'loan' | 'deposit';
  /** What they applied for, e.g. "Gold Loan" or "MNSN Deposit — 333 Days". */
  product: string;
  /** Application reference number from the backend. */
  reference: number;
}

/** Shows the "Thank you — we'll call you back" popup after any loan or deposit application. */
@Injectable({ providedIn: 'root' })
export class ThankYouService {
  private details = signal<ThankYouDetails | null>(null);
  readonly current = this.details.asReadonly();

  show(details: ThankYouDetails): void {
    this.details.set(details);
  }

  close(): void {
    this.details.set(null);
  }
}
