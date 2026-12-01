import {isPlatformBrowser} from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  PLATFORM_ID,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {Router, RouterLink, RouterLinkActive, RouterOutlet} from '@angular/router';
import {formatFCFA} from '../core/domain/format';
import {Customer, Product, Sale} from '../core/domain/models';
import {Permission, getRoleLabelFR} from '../core/domain/permissions';
import {ApiService} from '../core/services/api';
import {AuthService} from '../core/services/auth';
import {NotificationService} from '../core/services/notifications';
import {OfflineService} from '../core/services/offline';
import {PwaService} from '../core/services/pwa';
import {TelemetryService} from '../core/services/telemetry';
import {ThemeService} from '../core/services/theme';
import {ToastService} from '../core/services/toast';

interface NavLinkItem {
  label: string;
  path: string;
  icon: string;
  permission?: Permission;
  driverOnly?: boolean;
}

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, MatIconModule, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:keydown)': 'onGlobalKeydown($event)',
  },
  template: `
    <div class="min-h-dvh bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      <!-- Desktop Sidebar -->
      <aside class="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 z-30">
        <div class="h-14 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
          <a routerLink="/dashboard" class="flex items-center gap-2.5 font-display font-bold text-lg tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            <span class="w-7 h-7 rounded-lg bg-[#0B5FFF] text-white flex items-center justify-center text-sm font-bold">D</span>
            <span>DepotFlow</span>
          </a>
        </div>

        <div class="px-4 py-3 border-b border-slate-100 dark:border-slate-800/80 space-y-2">
          @if (auth.userDepots().length > 1) {
            <div>
              <label for="sidebar-depot-switch" class="sr-only">Changer de dépôt</label>
              <select
                id="sidebar-depot-switch"
                [value]="auth.depot()?.id || ''"
                (change)="onSwitchDepot($event)"
                class="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0B5FFF]"
              >
                @for (entry of auth.userDepots(); track entry.depot.id) {
                  <option [value]="entry.depot.id">{{ entry.depot.name }}</option>
                }
              </select>
            </div>
          } @else {
            <div class="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {{ auth.depot()?.name || 'Mon Dépôt' }}
            </div>
          }
          <div class="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span class="truncate">{{ auth.depot()?.city || 'Abengourou' }} · {{ roleLabel() }}</span>
            @if (auth.role() === 'owner') {
              <a
                routerLink="/onboarding"
                class="text-[11px] font-semibold text-[#0B5FFF] hover:underline whitespace-nowrap shrink-0"
              >
                + Nouveau dépôt
              </a>
            }
          </div>
        </div>

        <nav class="flex-1 overflow-y-auto px-3 py-3 space-y-0.5" aria-label="Navigation principale">
          @for (item of visibleLinks(); track item.path) {
            <a
              [routerLink]="item.path"
              routerLinkActive="bg-[#0B5FFF]/10 text-[#0B5FFF] dark:text-[#60A5FA] font-semibold"
              class="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              <mat-icon class="!text-[20px] !w-[20px] !h-[20px] shrink-0">{{ item.icon }}</mat-icon>
              <span class="truncate">{{ item.label }}</span>
            </a>
          }
        </nav>

        <div class="p-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
          @if (pwa.canShowInstallAction()) {
            <button
              type="button"
              (click)="pwa.promptInstall()"
              class="w-full flex items-center justify-center gap-2 rounded-xl bg-[#0B5FFF]/10 hover:bg-[#0B5FFF]/15 text-[#0B5FFF] dark:text-[#60A5FA] px-3 py-2 text-xs font-semibold transition-colors"
            >
              <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">install_mobile</mat-icon>
              <span>Installer l'app (PWA)</span>
            </button>
          }

          <div class="flex items-center justify-between gap-2 px-2 py-1.5">
            <div class="min-w-0">
              <div class="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {{ auth.user()?.full_name }}
              </div>
              <div class="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {{ auth.user()?.email }}
              </div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <button
                type="button"
                (click)="theme.toggle()"
                [attr.aria-label]="theme.isDark() ? 'Activer le mode clair' : 'Activer le mode sombre'"
                class="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">
                  {{ theme.isDark() ? 'light_mode' : 'dark_mode' }}
                </mat-icon>
              </button>
              <button
                type="button"
                (click)="logout()"
                aria-label="Se déconnecter"
                class="p-2 rounded-lg text-slate-500 hover:text-[#DC2626] hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">logout</mat-icon>
              </button>
            </div>
          </div>
        </div>
      </aside>

      <!-- Main Workspace -->
      <div class="flex-1 lg:pl-64 flex flex-col min-w-0">
        <!-- Top Header Bar -->
        <header class="sticky top-0 z-20 pt-safe bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-3 sm:px-6">
          <div class="min-h-14 flex items-center justify-between gap-2 sm:gap-3">
          <div class="flex items-center gap-2 min-w-0">
            <span class="lg:hidden w-7 h-7 rounded-lg bg-[#0B5FFF] text-white flex items-center justify-center text-xs font-bold shrink-0">D</span>
            <div class="min-w-0">
              <div class="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {{ auth.depot()?.name || 'DepotFlow' }}
              </div>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            @if (!pwa.isOnline()) {
              <span class="inline-flex items-center gap-1 rounded-lg bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FBBF24] px-2.5 py-1 text-xs font-medium whitespace-nowrap">
                <mat-icon class="!text-[15px] !w-[15px] !h-[15px]">cloud_off</mat-icon>
                <span>Hors ligne</span>
              </span>
            }
            @if (pwa.canShowInstallAction()) {
              <button
                type="button"
                (click)="pwa.promptInstall()"
                aria-label="Installer DepotFlow en PWA"
                class="lg:hidden inline-flex items-center gap-1 rounded-lg bg-[#0B5FFF]/10 text-[#0B5FFF] dark:text-[#60A5FA] px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap"
              >
                <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">install_mobile</mat-icon>
                <span>PWA</span>
              </button>
            }
            @if (offline.pendingCount() > 0) {
              <button
                type="button"
                (click)="offline.syncPendingSales()"
                class="inline-flex items-center gap-1 rounded-lg bg-[#0B5FFF]/10 text-[#0B5FFF] dark:text-[#60A5FA] px-2.5 py-1 text-xs font-medium whitespace-nowrap"
              >
                <mat-icon class="!text-[15px] !w-[15px] !h-[15px]">sync</mat-icon>
                <span>{{ offline.pendingCount() }} en attente</span>
              </button>
            }

            <button
              type="button"
              (click)="openSearch()"
              aria-label="Recherche globale (Ctrl+K)"
              class="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 px-2.5 sm:px-3 py-1.5 min-h-[42px] text-xs text-slate-500 dark:text-slate-300 whitespace-nowrap"
            >
              <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">search</mat-icon>
              <span class="hidden sm:inline">Rechercher...</span>
              <span class="hidden md:inline font-mono text-[10px] text-slate-400">Ctrl+K</span>
            </button>

            <a
              routerLink="/notifications"
              aria-label="Notifications"
              class="relative inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 w-10 h-10 text-slate-600 dark:text-slate-300"
            >
              <mat-icon class="!text-[19px] !w-[19px] !h-[19px]">notifications_none</mat-icon>
              @if (notifications.unreadCount() > 0) {
                <span class="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#DC2626] text-white text-[10px] font-mono font-bold flex items-center justify-center">
                  {{ notifications.unreadCount() > 9 ? '9+' : notifications.unreadCount() }}
                </span>
              }
            </a>

            @if (auth.can('create_sale')) {
              <a
                routerLink="/new-sale"
                class="hidden sm:inline-flex items-center gap-1.5 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white text-xs sm:text-sm font-semibold px-3.5 py-2 min-h-[42px] transition-colors whitespace-nowrap shrink-0"
              >
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">add_shopping_cart</mat-icon>
                <span>Nouvelle vente</span>
              </a>
            }
          </div>
          </div>
        </header>

        <!-- Install PWA Banner (dismissible, non-blocking) -->
        @if (pwa.shouldShowBanner()) {
          <div class="bg-[#0B5FFF]/8 dark:bg-[#0B5FFF]/15 border-b border-[#0B5FFF]/20 px-4 py-2 flex items-center justify-between gap-3">
            <div class="flex items-center gap-2 min-w-0 text-xs sm:text-sm text-slate-800 dark:text-slate-200">
              <mat-icon class="text-[#0B5FFF] !text-[18px] !w-[18px] !h-[18px] shrink-0">install_mobile</mat-icon>
              <span class="truncate">Téléchargeable uniquement en PWA — installez DepotFlow sur votre écran d'accueil.</span>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <button
                type="button"
                (click)="pwa.promptInstall()"
                class="rounded-lg bg-[#0B5FFF] text-white text-xs font-semibold px-3 py-1.5 whitespace-nowrap"
              >
                Installer
              </button>
              <button
                type="button"
                (click)="pwa.dismissBanner()"
                aria-label="Masquer la bannière d'installation"
                class="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              >
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">close</mat-icon>
              </button>
            </div>
          </div>
        }

        <!-- Page Content -->
        <main class="flex-1 p-3 sm:p-5 lg:p-6 pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] lg:pb-8 px-safe max-w-7xl w-full mx-auto">
          <router-outlet />
        </main>
      </div>

      <!-- Mobile & Tablet Portrait Floating "+ Vente" Button (thumb zone, above iOS/Android safe bottom bar) -->
      @if (auth.can('create_sale')) {
        <a
          routerLink="/new-sale"
          class="sm:hidden fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] right-4 z-30 inline-flex items-center gap-1.5 rounded-2xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white shadow-lg shadow-[#0B5FFF]/30 px-4 py-3 min-h-[48px] text-sm font-semibold active:scale-95 transition-transform"
        >
          <mat-icon class="!text-[20px] !w-[20px] !h-[20px]">add</mat-icon>
          <span>Vente</span>
        </a>
      }

      <!-- Mobile Fixed Bottom Navigation Bar -->
      <nav
        class="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe"
        aria-label="Navigation mobile"
      >
        <div class="grid grid-cols-5 h-16 items-center">
          @if (auth.role() === 'driver') {
            <a
              routerLink="/deliveries"
              routerLinkActive="text-[#0B5FFF] dark:text-[#60A5FA]"
              class="col-span-3 flex flex-col items-center justify-center gap-0.5 text-slate-500 dark:text-slate-400 h-full"
            >
              <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">local_shipping</mat-icon>
              <span class="text-[11px] font-medium">Mes livraisons</span>
            </a>
            <a
              routerLink="/notifications"
              routerLinkActive="text-[#0B5FFF] dark:text-[#60A5FA]"
              class="flex flex-col items-center justify-center gap-0.5 text-slate-500 dark:text-slate-400 h-full"
            >
              <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">notifications</mat-icon>
              <span class="text-[11px] font-medium">Alertes</span>
            </a>
            <button
              type="button"
              (click)="mobileDrawerOpen.set(true)"
              class="flex flex-col items-center justify-center gap-0.5 text-slate-500 dark:text-slate-400 h-full"
            >
              <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">menu</mat-icon>
              <span class="text-[11px] font-medium">Plus</span>
            </button>
          } @else {
            <a
              routerLink="/dashboard"
              routerLinkActive="text-[#0B5FFF] dark:text-[#60A5FA]"
              class="flex flex-col items-center justify-center gap-0.5 text-slate-500 dark:text-slate-400 h-full"
            >
              <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">dashboard</mat-icon>
              <span class="text-[11px] font-medium">Accueil</span>
            </a>
            <a
              routerLink="/sales"
              routerLinkActive="text-[#0B5FFF] dark:text-[#60A5FA]"
              class="flex flex-col items-center justify-center gap-0.5 text-slate-500 dark:text-slate-400 h-full"
            >
              <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">receipt_long</mat-icon>
              <span class="text-[11px] font-medium">Ventes</span>
            </a>
            <a
              routerLink="/stock"
              routerLinkActive="text-[#0B5FFF] dark:text-[#60A5FA]"
              class="flex flex-col items-center justify-center gap-0.5 text-slate-500 dark:text-slate-400 h-full"
            >
              <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">inventory_2</mat-icon>
              <span class="text-[11px] font-medium">Stock</span>
            </a>
            <a
              routerLink="/customers"
              routerLinkActive="text-[#0B5FFF] dark:text-[#60A5FA]"
              class="flex flex-col items-center justify-center gap-0.5 text-slate-500 dark:text-slate-400 h-full"
            >
              <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">people</mat-icon>
              <span class="text-[11px] font-medium">Clients</span>
            </a>
            <button
              type="button"
              (click)="mobileDrawerOpen.set(true)"
              class="flex flex-col items-center justify-center gap-0.5 text-slate-500 dark:text-slate-400 h-full"
            >
              <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">apps</mat-icon>
              <span class="text-[11px] font-medium">Plus</span>
            </button>
          }
        </div>
      </nav>

      <!-- Mobile "Plus" Bottom Sheet Drawer -->
      @if (mobileDrawerOpen()) {
        <div class="lg:hidden fixed inset-0 z-50 flex items-end">
          <button
            type="button"
            aria-label="Fermer le menu"
            (click)="mobileDrawerOpen.set(false)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <div class="relative z-10 w-full max-h-[85dvh] overflow-y-auto touch-scroll rounded-t-3xl bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 p-4 pb-[calc(2rem+env(safe-area-inset-bottom,0px))] space-y-4">
            <div class="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto"></div>
            <div class="flex items-center justify-between px-1">
              <div>
                <div class="text-sm font-semibold text-slate-900 dark:text-slate-100">{{ auth.user()?.full_name }}</div>
                <div class="text-xs text-slate-500 dark:text-slate-400">{{ roleLabel() }} · {{ auth.depot()?.name }}</div>
              </div>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  (click)="theme.toggle()"
                  class="rounded-xl border border-slate-200 dark:border-slate-700 p-2.5 min-h-[44px] min-w-[44px] flex items-center justify-center"
                  aria-label="Changer le thème"
                >
                  <mat-icon>{{ theme.isDark() ? 'light_mode' : 'dark_mode' }}</mat-icon>
                </button>
                <button
                  type="button"
                  (click)="logout()"
                  class="rounded-xl border border-slate-200 dark:border-slate-700 p-2.5 min-h-[44px] min-w-[44px] flex items-center justify-center text-[#DC2626]"
                  aria-label="Déconnexion"
                >
                  <mat-icon>logout</mat-icon>
                </button>
              </div>
            </div>

            <div class="grid grid-cols-3 sm:grid-cols-4 gap-2">
              @for (item of visibleLinks(); track item.path) {
                <a
                  [routerLink]="item.path"
                  (click)="mobileDrawerOpen.set(false)"
                  routerLinkActive="bg-[#0B5FFF]/10 text-[#0B5FFF] border-[#0B5FFF]/30"
                  class="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 p-3 min-h-[76px] text-center text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">{{ item.icon }}</mat-icon>
                  <span class="leading-tight">{{ item.label }}</span>
                </a>
              }
            </div>
          </div>
        </div>
      }

      <!-- Global Search Modal (Ctrl/Cmd + K) -->
      @if (searchOpen()) {
        <div class="fixed inset-0 z-50 flex items-start justify-center p-4 pt-16 sm:pt-24">
          <button
            type="button"
            aria-label="Fermer la recherche"
            (click)="searchOpen.set(false)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <div class="relative z-10 w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div class="flex items-center gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <mat-icon class="text-slate-400">search</mat-icon>
              <input
                #searchInput
                type="text"
                [formControl]="searchCtrl"
                placeholder="Rechercher un client, produit ou n° de vente..."
                class="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 focus:outline-none min-h-[36px]"
              />
              <button
                type="button"
                (click)="searchOpen.set(false)"
                class="text-xs text-slate-400 hover:text-slate-600 px-2 py-1"
              >
                Échap
              </button>
            </div>
            <div class="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              @if (searchResults().length === 0) {
                <div class="p-6 text-center text-sm text-slate-500">
                  Aucun résultat pour cette recherche.
                </div>
              } @else {
                @for (res of searchResults(); track res.id) {
                  <button
                    type="button"
                    (click)="navigateSearch(res.route)"
                    class="w-full px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-3"
                  >
                    <div class="min-w-0">
                      <div class="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">{{ res.title }}</div>
                      <div class="text-xs text-slate-500 dark:text-slate-400 truncate">{{ res.subtitle }}</div>
                    </div>
                    <span class="text-xs font-mono text-slate-500 shrink-0">{{ res.meta }}</span>
                  </button>
                }
              }
            </div>
          </div>
        </div>
      }

    </div>
  `,
})
export class Shell {
  readonly auth = inject(AuthService);
  readonly pwa = inject(PwaService);
  readonly theme = inject(ThemeService);
  readonly offline = inject(OfflineService);
  readonly notifications = inject(NotificationService);
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly telemetry = inject(TelemetryService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly searchInput = viewChild<ElementRef<HTMLInputElement>>('searchInput');
  readonly mobileDrawerOpen = signal(false);
  readonly searchOpen = signal(false);
  readonly searchCtrl = new FormControl('', {nonNullable: true});
  readonly searchQuery = signal('');

  private readonly cachedSearchProducts = signal<Product[]>([]);
  private readonly cachedSearchCustomers = signal<Customer[]>([]);
  private readonly cachedSearchSales = signal<Sale[]>([]);

  private readonly allLinks: NavLinkItem[] = [
    {label: 'Tableau de bord', path: '/dashboard', icon: 'dashboard', permission: 'view_dashboard'},
    {label: 'Nouvelle vente', path: '/new-sale', icon: 'add_shopping_cart', permission: 'create_sale'},
    {label: 'Ventes', path: '/sales', icon: 'receipt_long', permission: 'create_sale'},
    {label: 'Stock', path: '/stock', icon: 'inventory_2', permission: 'view_dashboard'},
    {label: 'Produits', path: '/products', icon: 'sell', permission: 'manage_products'},
    {label: 'Consignes', path: '/deposits', icon: 'sync_alt', permission: 'manage_deposits'},
    {label: 'Clients & crédits', path: '/customers', icon: 'people', permission: 'manage_customers'},
    {label: 'Livraisons', path: '/deliveries', icon: 'local_shipping'},
    {label: 'Livreurs', path: '/drivers', icon: 'two_wheeler', permission: 'assign_deliveries'},
    {label: 'Approvisionnements', path: '/restocks', icon: 'local_mall', permission: 'manage_restocks'},
    {label: 'Commandes suggérées', path: '/suggested-orders', icon: 'shopping_cart_checkout', permission: 'manage_restocks'},
    {label: 'Dépenses', path: '/expenses', icon: 'payments', permission: 'manage_expenses'},
    {label: 'Caisse', path: '/cash', icon: 'point_of_sale', permission: 'manage_cash'},
    {label: 'Rapports & exports', path: '/reports', icon: 'bar_chart', permission: 'view_reports'},
    {
      label: 'Relevé certifié',
      path: '/certified-statements',
      icon: 'verified',
      permission: 'manage_certified_statements',
    },
    {label: 'Assistant IA', path: '/assistant', icon: 'auto_awesome', permission: 'use_ai_assistant'},
    {label: 'Notifications', path: '/notifications', icon: 'notifications'},
    {label: 'Journal d\'activité', path: '/activity-log', icon: 'history', permission: 'view_audit_log'},
    {label: 'Santé du système', path: '/system-health', icon: 'monitor_heart', permission: 'view_observability'},
    {label: 'Sauvegardes', path: '/backups', icon: 'backup', permission: 'view_observability'},
    {label: 'Usage', path: '/usage', icon: 'insights', permission: 'view_observability'},
    {label: 'Paramètres', path: '/settings', icon: 'settings', permission: 'manage_settings'},
  ];

  readonly visibleLinks = computed(() => {
    const role = this.auth.role();
    if (role === 'driver') {
      return [
        {label: 'Mes livraisons', path: '/deliveries', icon: 'local_shipping'},
        {label: 'Notifications', path: '/notifications', icon: 'notifications'},
      ];
    }
    return this.allLinks.filter((l) => !l.permission || this.auth.can(l.permission));
  });

  readonly roleLabel = computed(() => {
    const r = this.auth.role();
    return r ? getRoleLabelFR(r) : '';
  });

  readonly searchResults = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const out: {id: string; title: string; subtitle: string; meta: string; route: string}[] = [];

    for (const p of this.cachedSearchProducts()) {
      if (!q || `${p.name} ${p.brand} ${p.size}`.toLowerCase().includes(q)) {
        out.push({
          id: p.id,
          title: p.name,
          subtitle: `Stock plein : ${p.qty_full} · Vides : ${p.qty_empty}`,
          meta: formatFCFA(p.sale_price),
          route: '/stock',
        });
      }
    }
    for (const c of this.cachedSearchCustomers()) {
      if (!q || `${c.name} ${c.phone} ${c.neighborhood}`.toLowerCase().includes(q)) {
        out.push({
          id: c.id,
          title: c.name,
          subtitle: `${c.phone} · ${c.neighborhood}`,
          meta: c.balance_due > 0 ? `Dette ${formatFCFA(c.balance_due)}` : 'À jour',
          route: '/customers',
        });
      }
    }
    for (const s of this.cachedSearchSales()) {
      if (!q || `${s.number} ${s.customer_name || ''}`.toLowerCase().includes(q)) {
        out.push({
          id: s.id,
          title: `Vente ${s.number}`,
          subtitle: s.customer_name || 'Client comptoir',
          meta: formatFCFA(s.total_due),
          route: '/sales',
        });
      }
    }
    return out.slice(0, 12);
  });

  constructor() {
    this.searchCtrl.valueChanges.subscribe((v) => this.searchQuery.set(v));
    if (isPlatformBrowser(this.platformId) && this.auth.isAuthenticated()) {
      void this.notifications.refreshUnread();
    }
  }

  onGlobalKeydown(e: KeyboardEvent): void {
    if (!isPlatformBrowser(this.platformId)) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      void this.openSearch();
    } else if (e.key === 'Escape' && this.searchOpen()) {
      this.searchOpen.set(false);
    }
  }

  async openSearch(): Promise<void> {
    this.searchOpen.set(true);
    this.searchCtrl.setValue('');
    if (isPlatformBrowser(this.platformId)) {
      setTimeout(() => this.searchInput()?.nativeElement.focus(), 0);
    }
    try {
      const [prodRes, custRes, salesRes] = await Promise.all([
        this.api.get<{items: Product[]}>('/products'),
        this.api.get<{items: Customer[]}>('/customers'),
        this.api.get<{items: Sale[]}>('/sales?page=1&page_size=20'),
      ]);
      this.cachedSearchProducts.set(prodRes.items);
      this.cachedSearchCustomers.set(custRes.items);
      this.cachedSearchSales.set(salesRes.items);
    } catch {
      this.cachedSearchProducts.set(this.offline.getCachedProducts());
      this.cachedSearchCustomers.set(this.offline.getCachedCustomers());
    }
  }

  navigateSearch(route: string): void {
    this.searchOpen.set(false);
    void this.router.navigateByUrl(route);
  }

  async onSwitchDepot(event: Event): Promise<void> {
    const select = event.target as HTMLSelectElement | null;
    const depotId = select?.value;
    if (!depotId || depotId === this.auth.depot()?.id) return;
    try {
      const session = await this.auth.switchDepot(depotId);
      this.toast.success(`Dépôt actif : ${session.depot.name}`);
      await this.router.navigateByUrl(session.user.role === 'driver' ? '/deliveries' : '/dashboard');
    } catch {
      this.toast.error('Impossible de changer de dépôt.');
    }
  }

  logout(): void {
    this.mobileDrawerOpen.set(false);
    this.auth.logout();
    this.toast.info('Déconnexion effectuée');
    void this.router.navigateByUrl('/login');
  }
}
