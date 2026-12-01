import {DOCUMENT, isPlatformBrowser} from '@angular/common';
import {HttpClient, HttpHeaders} from '@angular/common/http';
import {Injectable, PLATFORM_ID, inject} from '@angular/core';
import {NavigationEnd, Router} from '@angular/router';
import {filter, firstValueFrom} from 'rxjs';
import {ErrorSeverity, UsageEventName} from '../domain/models';
import {
  sanitizeRouteForTelemetry,
  sanitizeTelemetryObject,
  sanitizeTelemetryText,
} from '../domain/pii-sanitizer';
import {AuthService} from './auth';

const ANON_SESSION_KEY = 'depotflow_anon_session_v1';

export interface ErrorCaptureResult {
  id: string;
  pii_scrubbed: boolean;
  scrubbed_fields_count: number;
  external_tracker_status: 'sent' | 'fallback_local' | 'disabled';
  external_event_id: string | null;
}

@Injectable({providedIn: 'root'})
export class TelemetryService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly doc = inject(DOCUMENT);

  private anonSessionId = 'anon_ssr';
  private lastTrackedRoute = '';

  constructor() {
    if (!isPlatformBrowser(this.platformId)) return;
    this.anonSessionId = this.getOrCreateAnonSessionId();

    this.router.events
      .pipe(filter((evt): evt is NavigationEnd => evt instanceof NavigationEnd))
      .subscribe((evt) => {
        const cleanScreen = sanitizeRouteForTelemetry(evt.urlAfterRedirects || evt.url);
        if (cleanScreen !== this.lastTrackedRoute) {
          this.lastTrackedRoute = cleanScreen;
          void this.trackUsage('page_view', cleanScreen);
        }
      });
  }

  private getOrCreateAnonSessionId(): string {
    try {
      const existing = this.doc.defaultView?.sessionStorage?.getItem(ANON_SESSION_KEY);
      if (existing) return existing;
      const fresh = `anon_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
      this.doc.defaultView?.sessionStorage?.setItem(ANON_SESSION_KEY, fresh);
      return fresh;
    } catch {
      return `anon_${Math.random().toString(36).slice(2, 10)}`;
    }
  }

  private authHeaders(): HttpHeaders {
    const token = this.auth.session()?.token;
    return token ? new HttpHeaders({Authorization: `Bearer ${token}`}) : new HttpHeaders();
  }

  async captureClientError(
    error: unknown,
    severity: ErrorSeverity = 'error',
    explicitRoute?: string,
  ): Promise<ErrorCaptureResult | null> {
    if (!isPlatformBrowser(this.platformId)) return null;
    try {
      const rawMsg =
        error instanceof Error
          ? error.message
          : typeof error === 'string'
            ? error
            : 'Erreur applicative inconnue';
      const rawStack = error instanceof Error ? (error.stack || '') : '';
      const rawCode =
        error && typeof error === 'object' && 'code' in error
          ? String((error as {code: unknown}).code)
          : error instanceof Error && error.name
            ? error.name
            : 'CLIENT_ERROR';

      // Scrub all personal data client-side BEFORE transmitting
      const scrubbedMsg = sanitizeTelemetryText(rawMsg);
      const scrubbedStack = sanitizeTelemetryText(rawStack.slice(0, 600));
      const cleanRoute = sanitizeRouteForTelemetry(explicitRoute || this.router.url || '/');

      return await firstValueFrom(
        this.http.post<ErrorCaptureResult>(
          '/api/observability/errors',
          {
            source: 'frontend',
            severity,
            error_code: rawCode.slice(0, 48),
            message: scrubbedMsg.cleaned,
            stack: scrubbedStack.cleaned,
            route: cleanRoute,
          },
          {headers: this.authHeaders()},
        ),
      );
    } catch {
      return null;
    }
  }

  async trackUsage(
    eventName: UsageEventName,
    screen?: string,
    durationMs: number | null = null,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    if (!isPlatformBrowser(this.platformId) || !this.auth.isAuthenticated()) return;
    try {
      const cleanScreen = sanitizeRouteForTelemetry(screen || this.router.url || '/');
      const {cleaned} = sanitizeTelemetryObject(metadata);
      await firstValueFrom(
        this.http.post(
          '/api/observability/usage',
          {
            events: [
              {
                session_anon_id: this.anonSessionId,
                event_name: eventName,
                screen: cleanScreen,
                duration_ms: durationMs,
                metadata: cleaned,
                occurred_at: new Date().toISOString(),
              },
            ],
          },
          {headers: this.authHeaders()},
        ),
      );
    } catch {
      // Telemetry must never disrupt user workflows
    }
  }
}
