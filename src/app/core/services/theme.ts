import {DOCUMENT, isPlatformBrowser} from '@angular/common';
import {Injectable, PLATFORM_ID, inject, signal} from '@angular/core';

const THEME_KEY = 'depotflow_theme';

@Injectable({providedIn: 'root'})
export class ThemeService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly doc = inject(DOCUMENT);
  readonly isDark = signal(false);

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      const saved = localStorage.getItem(THEME_KEY);
      const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
      const dark = saved ? saved === 'dark' : Boolean(prefersDark);
      this.applyTheme(dark);
    }
  }

  toggle(): void {
    this.applyTheme(!this.isDark());
  }

  setDark(dark: boolean): void {
    this.applyTheme(dark);
  }

  private applyTheme(dark: boolean): void {
    this.isDark.set(dark);
    if (!isPlatformBrowser(this.platformId)) return;
    const html = this.doc.documentElement;
    if (dark) {
      html.classList.add('dark');
      localStorage.setItem(THEME_KEY, 'dark');
    } else {
      html.classList.remove('dark');
      localStorage.setItem(THEME_KEY, 'light');
    }
    const metaTheme = this.doc.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', dark ? '#0F172A' : '#0B5FFF');
    }
  }
}
