import {isPlatformBrowser} from '@angular/common';
import {Injectable, Injector, PLATFORM_ID, computed, inject, signal} from '@angular/core';
import {Customer, Product} from '../domain/models';
import {ApiService, AppApiError} from './api';
import {PwaService} from './pwa';
import {TelemetryService} from './telemetry';
import {ToastService} from './toast';

const QUEUE_KEY = 'depotflow_offline_sales_v1';
const PRODUCTS_CACHE_KEY = 'depotflow_cache_products_v1';
const CUSTOMERS_CACHE_KEY = 'depotflow_cache_customers_v1';

export interface QueuedOfflineSale {
  client_uuid: string;
  created_at: string;
  total_due: number;
  customer_label: string;
  payload: Record<string, unknown>;
  sync_error?: string;
}

@Injectable({providedIn: 'root'})
export class OfflineService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly api = inject(ApiService);
  private readonly pwa = inject(PwaService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);

  readonly queuedSales = signal<QueuedOfflineSale[]>([]);
  readonly isSyncing = signal(false);
  readonly lastSyncAt = signal<string | null>(null);
  readonly pendingCount = computed(() => this.queuedSales().length);

  constructor() {
    if (!isPlatformBrowser(this.platformId)) return;
    this.loadQueue();
    window.addEventListener('online', () => {
      if (this.queuedSales().length > 0) {
        void this.syncPendingSales();
      }
    });
  }

  private loadQueue(): void {
    try {
      const raw = localStorage.getItem(QUEUE_KEY);
      if (raw) {
        this.queuedSales.set(JSON.parse(raw) as QueuedOfflineSale[]);
      }
    } catch {
      this.queuedSales.set([]);
    }
  }

  private saveQueue(items: QueuedOfflineSale[]): void {
    this.queuedSales.set(items);
    if (isPlatformBrowser(this.platformId)) {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
    }
  }

  cacheProducts(products: Product[]): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      localStorage.setItem(PRODUCTS_CACHE_KEY, JSON.stringify(products));
    } catch {
      // Ignore quota errors
    }
  }

  getCachedProducts(): Product[] {
    if (!isPlatformBrowser(this.platformId)) return [];
    try {
      const raw = localStorage.getItem(PRODUCTS_CACHE_KEY);
      return raw ? (JSON.parse(raw) as Product[]) : [];
    } catch {
      return [];
    }
  }

  cacheCustomers(customers: Customer[]): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      localStorage.setItem(CUSTOMERS_CACHE_KEY, JSON.stringify(customers));
    } catch {
      // Ignore quota errors
    }
  }

  getCachedCustomers(): Customer[] {
    if (!isPlatformBrowser(this.platformId)) return [];
    try {
      const raw = localStorage.getItem(CUSTOMERS_CACHE_KEY);
      return raw ? (JSON.parse(raw) as Customer[]) : [];
    } catch {
      return [];
    }
  }

  enqueueSale(item: QueuedOfflineSale): void {
    const existing = this.queuedSales();
    if (existing.some((q) => q.client_uuid === item.client_uuid)) return;
    this.saveQueue([...existing, item]);
    try {
      void this.injector.get(TelemetryService).trackUsage('offline_sale_queued', '/new-sale');
    } catch {
      // Ignore if telemetry unavailable
    }
  }

  removeFromQueue(clientUuid: string): void {
    this.saveQueue(this.queuedSales().filter((q) => q.client_uuid !== clientUuid));
  }

  async syncPendingSales(): Promise<{synced: number; remaining: number}> {
    if (this.isSyncing() || !this.pwa.isOnline() || this.queuedSales().length === 0) {
      return {synced: 0, remaining: this.queuedSales().length};
    }
    this.isSyncing.set(true);
    let syncedCount = 0;
    const remaining: QueuedOfflineSale[] = [];

    for (const entry of this.queuedSales()) {
      try {
        await this.api.post('/sales', entry.payload);
        syncedCount += 1;
      } catch (err) {
        if (err instanceof AppApiError && err.status === 0) {
          remaining.push(entry);
        } else {
          const msg = err instanceof Error ? err.message : 'Conflit lors de la synchronisation';
          remaining.push({...entry, sync_error: msg});
        }
      }
    }

    this.saveQueue(remaining);
    if (syncedCount > 0) {
      this.lastSyncAt.set(new Date().toISOString());
    }
    this.isSyncing.set(false);

    if (syncedCount > 0) {
      try {
        void this.injector.get(TelemetryService).trackUsage('offline_sale_synced', '/new-sale', null, {
          synced_count: syncedCount,
        });
      } catch {
        // Ignore if telemetry unavailable
      }
      this.toast.success(
        `${syncedCount} vente(s) synchronisée(s)`,
        'Les ventes saisies hors ligne ont été enregistrées sur le serveur.',
      );
    }
    if (remaining.some((r) => Boolean(r.sync_error))) {
      this.toast.warning(
        'Conflit de synchronisation détecté',
        'Vérifiez la file hors ligne (ex. stock insuffisant).',
      );
    }
    return {synced: syncedCount, remaining: remaining.length};
  }
}
