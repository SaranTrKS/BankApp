export interface CustomerLoanApplicationSummary {
  id: number;
  loan_type: string;
  amount: number;
  tenure_months: number;
  purpose: string | null;
  created_at: string;
}

export interface CustomerDepositApplicationSummary {
  id: number;
  scheme_name: string;
  customer_type: string;
  amount: number;
  tenure_days: number;
  projected_value: number;
  created_at: string;
}

export interface CustomerSummary {
  id: number;
  username: string;
  full_name: string | null;
  age: number | null;
  mobile: string | null;
  email: string | null;
  branch_code: number | null;
  branch_name: string | null;
  /** Set when the customer moved here from another branch. */
  previous_branch_name: string | null;
  branch_changed_at: string | null;
  /** Manager call log summary (see CustomerContact). */
  contact_count: number;
  last_contacted_at: string | null;
  last_contact_outcome: ContactOutcome | null;
  loan_applications: CustomerLoanApplicationSummary[];
  deposit_applications: CustomerDepositApplicationSummary[];
}

export type CallbackStatus = 'new' | 'contacted';

/** A kiosk "please call me back" request. The mobile number is not verified. */
export interface CallbackRequestRow {
  id: number;
  full_name: string;
  mobile: string;
  interest_type: 'deposit' | 'loan' | 'general';
  interest_ref: string | null;
  interest_label: string | null;
  amount: number | null;
  branch_code: number;
  branch_name: string | null;
  source: string;
  status: CallbackStatus;
  created_at: string;
  contacted_at: string | null;
  contacted_by_username: string | null;
}

export type ContactOutcome = 'spoke' | 'no_answer' | 'call_back' | 'will_visit' | 'completed' | 'not_interested';

/** Same list as schemas.ContactOutcome in the backend. */
export const CONTACT_OUTCOMES: { value: ContactOutcome; label: string }[] = [
  { value: 'spoke', label: 'Spoke to customer' },
  { value: 'no_answer', label: 'No answer' },
  { value: 'call_back', label: 'Asked to call back later' },
  { value: 'will_visit', label: 'Will visit the branch' },
  { value: 'completed', label: 'Application completed' },
  { value: 'not_interested', label: 'Not interested' },
];

export function outcomeLabel(outcome: string | null): string {
  return CONTACT_OUTCOMES.find((o) => o.value === outcome)?.label ?? outcome ?? '';
}

/** One logged call to a registered customer (append-only). */
export interface CustomerContact {
  id: number;
  outcome: ContactOutcome;
  note: string | null;
  created_at: string;
  manager_username: string | null;
  branch_code: number | null;
  branch_name: string | null;
}

