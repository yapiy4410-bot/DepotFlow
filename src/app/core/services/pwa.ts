import {isPlatformBrowser} from '@angular/common';
import {Injectable, PLATFORM_ID, computed, inject, signal} from '@angular/core';
import {NavigationEnd, Router} from '@angular/router';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{outcome: 'accepted' | 'dismissed'; platform: string}>;
}

const DISMISS_KEY = 'depotflow_pwa_banner_dismissed';
const GATE_BYPASS_KEY = 'depotflow_pwa_browser_bypass_v1';

@Injectable({providedIn: 'root'})
export class PwaService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly router = inject(Router);

  private deferredPrompt: BeforeInstallPromptEvent | null = null;
  readonly canInstallNative = signal(false);
  readonly isInstalled = signal(false);
  readonly isIOS = signal(false);
  readonly isAndroid = signal(false);
  readonly isEmbeddedPreview = signal(false);
  readonly isOnline = signal(true);
  readonly swActive = signal(false);
  readonly bannerDismissed = signal(false);
  readonly browserGateBypassed = signal(false);
  readonly isPublicVerifyRoute = signal(false);
  readonly showGuideModal = signal(false);

  readonly canShowInstallAction = computed(() => !this.isInstalled());
  readonly shouldShowBanner = computed(() => !this.isInstalled() && !this.bannerDismissed());
  readonly showBrowserGate = computed(
    () =>
      !this.isInstalled() &&
      !this.isEmbeddedPreview() &&
      !this.browserGateBypassed() &&
      !this.isPublicVerifyRoute(),
  );

  constructor() {
    if (!isPlatformBrowser(this.platformId)) return;

    const updatePublicVerifyFlag = () => {
      this.isPublicVerifyRoute.set(window.location.pathname.startsWith('/verify'));
    };
    updatePublicVerifyFlag();
    this.router.events.subscribe((evt) => {
      if (evt instanceof NavigationEnd) {
        updatePublicVerifyFlag();
      }
    });

    this.isOnline.set(navigator.onLine);
    const nav = navigator as unknown as {standalone?: boolean};
    const standaloneMedia = window.matchMedia?.('(display-mode: standalone)');
    const standalone = Boolean(standaloneMedia?.matches) || nav.standalone === true;
    this.isInstalled.set(standalone);

    standaloneMedia?.addEventListener?.('change', (evt) => {
      if (evt.matches) {
        this.isInstalled.set(true);
      }
    });

    try {
      this.isEmbeddedPreview.set(window.self !== window.top);
    } catch {
      this.isEmbeddedPreview.set(true);
    }

    const ua = navigator.userAgent.toLowerCase();
    this.isIOS.set(/iphone|ipad|ipod/.test(ua));
    this.isAndroid.set(/android/.test(ua));
    this.bannerDismissed.set(localStorage.getItem(DISMISS_KEY) === '1');
    try {
      this.browserGateBypassed.set(sessionStorage.getItem(GATE_BYPASS_KEY) === '1');
    } catch {
      this.browserGateBypassed.set(false);
    }

    window.addEventListener('online', () => this.isOnline.set(true));
    window.addEventListener('offline', () => this.isOnline.set(false));

    window.addEventListener('beforeinstallprompt', (e: Event) => {
      e.preventDefault();
      this.deferredPrompt = e as BeforeInstallPromptEvent;
      this.canInstallNative.set(true);
    });

    window.addEventListener('appinstalled', () => {
      this.isInstalled.set(true);
      this.canInstallNative.set(false);
      this.showGuideModal.set(false);
      this.deferredPrompt = null;
    });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js', {scope: '/'})
        .then((reg) => {
          this.swActive.set(Boolean(reg.active || reg.installing || reg.waiting));
          void reg.update().catch(() => undefined);
        })
        .catch(() => undefined);
    }
  }

  async promptInstall(): Promise<boolean> {
    if (this.deferredPrompt) {
      await this.deferredPrompt.prompt();
      const {outcome} = await this.deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        this.isInstalled.set(true);
        this.canInstallNative.set(false);
        this.deferredPrompt = null;
        return true;
      }
      return false;
    }
    this.showGuideModal.set(true);
    return false;
  }

  bypassBrowserGate(): void {
    this.browserGateBypassed.set(true);
    if (isPlatformBrowser(this.platformId)) {
      try {
        sessionStorage.setItem(GATE_BYPASS_KEY, '1');
      } catch {
        // Ignore storage restrictions
      }
    }
  }

  dismissBanner(): void {
    this.bannerDismissed.set(true);
    if (isPlatformBrowser(this.platformId)) {
      localStorage.setItem(DISMISS_KEY, '1');
    }
  }
}
