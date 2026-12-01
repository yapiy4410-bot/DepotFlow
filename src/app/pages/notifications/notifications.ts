import {ChangeDetectionStrategy, Component, OnInit, computed, inject, signal} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {RouterLink} from '@angular/router';
import {formatDateTimeCI} from '../../core/domain/format';
import {AppNotification, NotificationType} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';
import {AuthService} from '../../core/services/auth';
import {NotificationService} from '../../core/services/notifications';
import {ToastService} from '../../core/services/toast';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatusBadge} from '../../shared/components/status-badge';

type NotificationFilter = 'all' | 'unread' | 'stock' | 'finance' | 'deliveries';

@Component({
  selector: 'app-notifications-page',
  imports: [RouterLink, MatIconModule, SkeletonLoader, ErrorState, EmptyState, StatusBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Centre de notifications
          </h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            {{ unreadCount() }} alerte(s) non lue(s) · {{ notifications().length }} au total
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          @if (auth.can('manage_products') || auth.can('view_dashboard')) {
            <button
              type="button"
              [disabled]="checkingStock()"
              (click)="runLowStockCheck()"
              class="inline-flex items-center gap-1.5 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white px-3.5 py-2 min-h-[42px] text-xs font-semibold disabled:opacity-50"
            >
              <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">inventory_2</mat-icon>
              <span>{{ checkingStock() ? 'Vérification...' : 'Vérifier les alertes stock' }}</span>
            </button>
          }
          @if (unreadCount() > 0) {
            <button
              type="button"
              (click)="markAllRead()"
              class="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 min-h-[42px] text-xs font-semibold"
            >
              <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">done_all</mat-icon>
              <span>Tout marquer comme lu</span>
            </button>
          }
        </div>
      </div>

      <!-- Filter Tabs -->
      <div class="flex flex-wrap items-center gap-1.5">
        @for (tab of filterTabs; track tab.key) {
          <button
            type="button"
            (click)="activeFilter.set(tab.key)"
            class="px-3 py-1.5 rounded-xl text-xs font-semibold min-h-[36px] border transition-colors"
            [class]="
              activeFilter() === tab.key
                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
            "
          >
            {{ tab.label }}
          </button>
        }
      </div>

      @if (loading()) {
        <app-skeleton-loader mode="list" [count]="4" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadNotifications()" />
      } @else if (filteredNotifications().length === 0) {
        <app-empty-state
          icon="notifications_none"
          [title]="notifications().length === 0 ? 'Aucune notification' : 'Aucune alerte dans cette catégorie'"
          [description]="
            notifications().length === 0
              ? 'Les alertes de stock faible, plafonds de crédit, livraisons ou écarts de caisse apparaîtront ici.'
              : 'Changez de filtre ou vérifiez le stock pour afficher d’autres alertes.'
          "
        />
      } @else {
        <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
          @for (n of filteredNotifications(); track n.id) {
            <div class="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3" [class.opacity-65]="n.is_read">
              <div class="space-y-1">
                <div class="flex flex-wrap items-center gap-2">
                  <app-status-badge
                    [label]="n.is_read ? 'Lu' : 'Nouveau'"
                    [tone]="n.is_read ? 'neutral' : 'warning'"
                  />
                  <app-status-badge
                    [label]="typeLabel(n.type)"
                    [tone]="typeTone(n.type)"
                  />
                  <span class="text-sm font-semibold text-slate-900 dark:text-white">{{ n.title }}</span>
                </div>
                <p class="text-xs text-slate-600 dark:text-slate-300">{{ n.message }}</p>
                <div class="text-[11px] text-slate-400">{{ formatDateTime(n.created_at) }}</div>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                @if (n.link) {
                  <a
                    [routerLink]="n.link"
                    (click)="markRead(n)"
                    class="inline-flex items-center gap-1 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 min-h-[38px] text-xs font-semibold"
                  >
                    <mat-icon class="!text-[15px] !w-[15px] !h-[15px]">open_in_new</mat-icon>
                    <span>Ouvrir</span>
                  </a>
                }
                @if (!n.is_read) {
                  <button
                    type="button"
                    (click)="markRead(n)"
                    class="rounded-xl bg-[#0B5FFF]/10 text-[#0B5FFF] px-3 py-2 min-h-[38px] text-xs font-semibold"
                  >
                    Marquer lu
                  </button>
                }
              </div>
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class NotificationsPage implements OnInit {
  private readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  private readonly notifSvc = inject(NotificationService);
  private readonly toast = inject(ToastService);

  readonly loading = signal(true);
  readonly checkingStock = signal(false);
  readonly errorMsg = signal('');
  readonly activeFilter = signal<NotificationFilter>('all');
  readonly notifications = signal<AppNotification[]>([]);

  readonly filterTabs: {key: NotificationFilter; label: string}[] = [
    {key: 'all', label: 'Toutes'},
    {key: 'unread', label: 'Non lues'},
    {key: 'stock', label: 'Stock'},
    {key: 'finance', label: 'Caisse & Crédits'},
    {key: 'deliveries', label: 'Livraisons'},
  ];

  readonly unreadCount = computed(() => this.notifications().filter((n) => !n.is_read).length);

  readonly filteredNotifications = computed(() => {
    const f = this.activeFilter();
    const list = this.notifications();
    if (f === 'unread') return list.filter((n) => !n.is_read);
    if (f === 'stock') return list.filter((n) => n.type === 'low_stock' || n.type === 'out_of_stock');
    if (f === 'finance') {
      return list.filter(
        (n) =>
          n.type === 'debt_limit' ||
          n.type === 'debt_overdue' ||
          n.type === 'cash_variance' ||
          n.type === 'deposit_overdue' ||
          n.type === 'sale_cancelled',
      );
    }
    if (f === 'deliveries') {
      return list.filter((n) => n.type === 'delivery_late' || n.type === 'delivery_failed');
    }
    return list;
  });

  ngOnInit(): void {
    void this.loadNotifications();
  }

  async loadNotifications(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const res = await this.api.get<{items: AppNotification[]}>('/notifications');
      this.notifications.set(res.items);
      this.notifSvc.setUnreadCount(res.items.filter((n) => !n.is_read).length);
    } catch (err) {
      this.errorMsg.set(
        err instanceof AppApiError ? err.message : 'Erreur lors du chargement des alertes.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  async runLowStockCheck(): Promise<void> {
    if (this.checkingStock()) return;
    this.checkingStock.set(true);
    try {
      const res = await this.api.post<{created_count: number; items: AppNotification[]}>(
        '/alerts/check-low-stock',
        {},
      );
      await this.loadNotifications();
      if (res.created_count > 0) {
        this.toast.info(
          'Alertes stock détectées',
          `${res.created_count} nouvelle(s) alerte(s) ajoutée(s).`,
        );
      } else {
        this.toast.success('Vérification terminée', 'Aucune nouvelle alerte de seuil détectée.');
      }
    } catch (err) {
      this.toast.error(
        'Vérification impossible',
        err instanceof AppApiError ? err.message : 'Erreur serveur.',
      );
    } finally {
      this.checkingStock.set(false);
    }
  }

  async markRead(n: AppNotification): Promise<void> {
    if (n.is_read) return;
    await this.api.patch(`/notifications/${n.id}/read`, {});
    this.notifications.update((list) =>
      list.map((item) => (item.id === n.id ? {...item, is_read: true} : item)),
    );
    this.notifSvc.setUnreadCount(this.unreadCount());
  }

  async markAllRead(): Promise<void> {
    await this.api.post('/notifications/read-all', {});
    this.notifications.update((list) => list.map((item) => ({...item, is_read: true})));
    this.notifSvc.setUnreadCount(0);
    this.toast.success('Toutes les alertes marquées comme lues');
  }

  typeLabel(type: NotificationType): string {
    switch (type) {
      case 'out_of_stock':
        return 'Rupture';
      case 'low_stock':
        return 'Stock faible';
      case 'debt_limit':
        return 'Plafond crédit';
      case 'debt_overdue':
        return 'Dette échue';
      case 'cash_variance':
        return 'Écart caisse';
      case 'delivery_late':
        return 'Livraison lente';
      case 'delivery_failed':
        return 'Livraison échouée';
      case 'sale_cancelled':
        return 'Vente annulée';
      case 'deposit_overdue':
        return 'Consigne échue';
      case 'weekly_backup':
      case 'backup_completed':
        return 'Sauvegarde';
      case 'backup_restore_failed':
        return 'Échec restauration';
      case 'error_spike':
        return 'Pic d\'erreurs';
    }
  }

  typeTone(type: NotificationType): 'danger' | 'warning' | 'info' | 'neutral' {
    if (
      type === 'out_of_stock' ||
      type === 'cash_variance' ||
      type === 'delivery_failed' ||
      type === 'backup_restore_failed' ||
      type === 'error_spike'
    ) {
      return 'danger';
    }
    if (type === 'low_stock' || type === 'debt_limit' || type === 'debt_overdue') {
      return 'warning';
    }
    return 'info';
  }

  formatDateTime(iso: string): string {
    return formatDateTimeCI(iso);
  }
}
