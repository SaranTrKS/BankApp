import { Component, OnInit, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ManagerService } from '../manager.service';
import { CONTACT_OUTCOMES, ContactOutcome, CustomerContact, outcomeLabel } from '../models';

/**
 * Call log for one customer, inside the manager dashboard's expanded row: the history of
 * calls (newest first, including calls logged at a previous branch) and a form to log a new
 * one. Entries are append-only — a record of what was said, not editable afterwards.
 */
@Component({
  selector: 'app-customer-contacts',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="contacts">
      <h4>Call log</h4>

      <div class="form">
        <select class="outcome" [ngModel]="outcome()" (ngModelChange)="outcome.set($event)" aria-label="Call outcome">
          <option [ngValue]="null" disabled>What happened on the call?</option>
          @for (o of outcomes; track o.value) {
            <option [ngValue]="o.value">{{ o.label }}</option>
          }
        </select>
        <textarea
          class="note"
          rows="2"
          maxlength="1000"
          placeholder="Notes from the call (optional) — e.g. what they need, documents, next step"
          [ngModel]="note()"
          (ngModelChange)="note.set($event)"
        ></textarea>
        <button type="button" class="save" [disabled]="saving()" (click)="save()">{{ saving() ? 'Saving…' : 'Save call' }}</button>
      </div>
      @if (error(); as msg) {
        <p class="error" role="alert">{{ msg }}</p>
      }

      @if (loading()) {
        <p class="muted">Loading call log…</p>
      } @else if (!entries().length) {
        <p class="muted">No calls logged yet.</p>
      } @else {
        <ul class="entries">
          @for (e of entries(); track e.id) {
            <li class="entry">
              <div class="entry__head">
                <span class="badge" [class]="'badge badge--' + e.outcome">{{ label(e.outcome) }}</span>
                <span class="entry__meta">{{ formatDate(e.created_at) }} · {{ e.manager_username }}{{ e.branch_name ? ' · ' + e.branch_name : '' }}</span>
              </div>
              @if (e.note) {
                <p class="entry__note">{{ e.note }}</p>
              }
            </li>
          }
        </ul>
      }
    </div>
  `,
  styleUrl: './customer-contacts.scss',
})
export class CustomerContacts implements OnInit {
  customerId = input.required<number>();
  /** Lets the dashboard update the row's "Follow-up" column without reloading. */
  logged = output<CustomerContact>();

  private managerService = inject(ManagerService);

  readonly outcomes = CONTACT_OUTCOMES;
  entries = signal<CustomerContact[]>([]);
  loading = signal(true);
  saving = signal(false);
  error = signal<string | null>(null);
  outcome = signal<ContactOutcome | null>(null);
  note = signal('');

  ngOnInit(): void {
    this.managerService.getContacts(this.customerId()).subscribe({
      next: (rows) => {
        this.entries.set(rows);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.error.set('Could not load the call log.');
      },
    });
  }

  save(): void {
    const outcome = this.outcome();
    if (!outcome) {
      this.error.set('Choose what happened on the call.');
      return;
    }
    this.error.set(null);
    this.saving.set(true);
    this.managerService.addContact(this.customerId(), { outcome, note: this.note().trim() || null }).subscribe({
      next: (entry) => {
        this.entries.update((rows) => [entry, ...rows]);
        this.outcome.set(null);
        this.note.set('');
        this.saving.set(false);
        this.logged.emit(entry);
      },
      error: (err) => {
        this.saving.set(false);
        this.error.set(err?.error?.detail && typeof err.error.detail === 'string' ? err.error.detail : 'Could not save the call. Please try again.');
      },
    });
  }

  label(outcome: string): string {
    return outcomeLabel(outcome);
  }

  formatDate(iso: string): string {
    // Stored as naive UTC by the backend.
    const utc = iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`;
    return new Date(utc).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  }
}
