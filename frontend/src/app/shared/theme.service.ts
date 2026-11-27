import { Injectable, computed, signal } from '@angular/core';

export type Theme = 'dark' | 'light';

const STORAGE_KEY = 'bankapp_theme';

/**
 * Light / dark theme for the customer pages (the manager dashboard is always light).
 * Dark is the default; a visitor's choice is remembered in this browser only.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private themeSignal = signal<Theme>(readSaved() ?? 'dark');
  readonly theme = this.themeSignal.asReadonly();
  readonly isDark = computed(() => this.themeSignal() === 'dark');

  toggle(): void {
    const next: Theme = this.isDark() ? 'light' : 'dark';
    this.themeSignal.set(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Private mode / storage blocked: the switch still works for this visit.
    }
  }
}

function readSaved(): Theme | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'dark' || value === 'light' ? value : null;
  } catch {
    return null;
  }
}
