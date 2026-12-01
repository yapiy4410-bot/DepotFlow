import {DOCUMENT, isPlatformBrowser} from '@angular/common';
import {ErrorHandler, Injectable, Injector, PLATFORM_ID, inject, signal} from '@angular/core';
import {sanitizeTelemetryText} from '../domain/pii-sanitizer';
import {TelemetryService} from './telemetry';

export interface FatalBoundaryError {
  message: string;
  timestamp: string;
}

export class ObservedTestError extends Error {
  readonly code = 'OBSERVED_TEST_ERROR';
  readonly nonBlocking = true;
  constructor(message: string) {
    super(message);
    this.name = 'ObservedTestError';
  }
}

const CHUNK_RELOAD_KEY = 'depotflow_chunk_reload_at';

function isChunkLoadError(error: unknown): boolean {
  const msg =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
      ? error
      : '';
  return (
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('ChunkLoadError') ||
    msg.includes('Loading chunk')
  );
}

@Injectable({providedIn: 'root'})
export class GlobalErrorBoundaryService {
  readonly fatalError = signal<FatalBoundaryError | null>(null);
  readonly errorHistory = signal<FatalBoundaryError[]>([]);

  capture(error: unknown): void {
    const rawMessage =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
        ? error
        : 'Une erreur inattendue est survenue dans l\'interface.';

    const message = isChunkLoadError(error)
      ? 'Une mise à jour de l\'application est disponible ou la connexion a été interrompue. Veuillez recharger la page.'
      : sanitizeTelemetryText(rawMessage).cleaned;

    const entry: FatalBoundaryError = {
      message,
      timestamp: new Date().toISOString(),
    };
    this.errorHistory.update((h) => [entry, ...h].slice(0, 20));
    this.fatalError.set(entry);
  }

  clear(): void {
    this.fatalError.set(null);
  }
}

@Injectable()
export class DepotFlowErrorHandler implements ErrorHandler {
  private readonly boundary = inject(GlobalErrorBoundaryService);
  private readonly injector = inject(Injector);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly doc = inject(DOCUMENT);

  handleError(error: unknown): void {
    const isObservedTest = error instanceof ObservedTestError;
    const isChunk = isChunkLoadError(error);
    const scrubbedMsg = sanitizeTelemetryText(
      error instanceof Error ? error.message : String(error),
    ).cleaned;
    console.error('[DepotFlow UI Error]', scrubbedMsg);

    if (isPlatformBrowser(this.platformId)) {
      try {
        const telemetry = this.injector.get(TelemetryService);
        void telemetry.captureClientError(
          error,
          isObservedTest ? 'warning' : isChunk ? 'warning' : 'error',
        );
      } catch {
        // Ignore if error occurs before TelemetryService is available
      }
    }

    if (isObservedTest) {
      return;
    }

    if (isPlatformBrowser(this.platformId) && isChunk) {
      const win = this.doc.defaultView;
      if (win) {
        try {
          const lastReload = Number(win.sessionStorage?.getItem(CHUNK_RELOAD_KEY) || '0');
          if (!lastReload || Date.now() - lastReload > 15_000) {
            win.sessionStorage?.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
            if (typeof win.caches !== 'undefined') {
              win.caches
                .keys()
                .then((keys) => Promise.all(keys.map((k) => win.caches.delete(k))))
                .catch(() => undefined)
                .finally(() => win.location.reload());
              return;
            }
            win.location.reload();
            return;
          }
        } catch {
          // Fall through to fatal error boundary UI
        }
      }
    }

    this.boundary.capture(error);
  }
}
