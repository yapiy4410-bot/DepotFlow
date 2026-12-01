import {ChangeDetectionStrategy, Component, computed, inject, signal} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {Product, ProductCategory} from '../../core/domain/models';
import {formatFCFA} from '../../core/domain/format';
import {ApiService} from '../../core/services/api';
import {AuthService} from '../../core/services/auth';
import {ToastService} from '../../core/services/toast';
import {ConfirmDialog} from '../../shared/components/confirm-dialog';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {MoneyText} from '../../shared/components/money-text';
import {ProductPictogram} from '../../shared/components/product-pictogram';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatCard} from '../../shared/components/stat-card';
import {StatusBadge} from '../../shared/components/status-badge';

@Component({
  selector: 'app-products-page',
  imports: [
    ReactiveFormsModule,
    MatIconModule,
    StatCard,
    StatusBadge,
    MoneyText,
    ProductPictogram,
    EmptyState,
    ErrorState,
    SkeletonLoader,
    ConfirmDialog,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-6">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
            Catalogue produits
          </h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            Bouteilles de gaz, bidons d'eau, tarifs en FCFA et consignes.
          </p>
        </div>

        <button
          type="button"
          (click)="openCreateModal()"
          class="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white text-sm font-semibold px-4 py-2.5 min-h-[44px] transition-colors whitespace-nowrap"
        >
          <mat-icon class="!text-[19px] !w-[19px] !h-[19px]">add</mat-icon>
          <span>Nouveau produit</span>
        </button>
      </div>

      @if (loading()) {
        <app-skeleton-loader mode="cards" [count]="4" />
        <app-skeleton-loader mode="list" [count]="5" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadProducts()" />
      } @else {
        <!-- Summary KPI Cards -->
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <app-stat-card
            label="Produits actifs"
            [value]="activeCount().toString()"
            [subtext]="'Sur ' + products().length + ' références'"
            icon="inventory_2"
          />
          <app-stat-card
            label="Favoris caisse"
            [value]="favoriteCount().toString()"
            subtext="Affichés en priorité"
            icon="star"
            valueClass="text-[#0B5FFF] dark:text-[#60A5FA]"
          />
          <app-stat-card
            label="Produits consignés"
            [value]="returnableCount().toString()"
            subtext="Avec emballage réutilisable"
            icon="sync_alt"
            valueClass="text-[#FF7A1A]"
          />
          <app-stat-card
            label="Stock plein total"
            [value]="totalFullStock().toString()"
            [subtext]="lowStockCount() > 0 ? lowStockCount() + ' en alerte' : 'Tous niveaux sains'"
            icon="propane_tank"
            [valueClass]="lowStockCount() > 0 ? 'text-[#D97706]' : 'text-[#16A34A]'"
          />
        </div>

        <!-- Search & Category Filter Bar -->
        <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div class="relative flex-1 max-w-md">
            <label for="products-search" class="sr-only">Rechercher un produit</label>
            <mat-icon class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 !text-[18px] !w-[18px] !h-[18px]">search</mat-icon>
            <input
              id="products-search"
              type="text"
              [formControl]="searchCtrl"
              placeholder="Rechercher par nom, marque ou format..."
              class="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2 min-h-[42px] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0B5FFF]"
            />
          </div>

          <div class="flex flex-wrap items-center gap-2">
            @for (cat of categoryTabs; track cat.key) {
              <button
                type="button"
                (click)="selectedCategory.set(cat.key)"
                class="rounded-xl px-3 py-2 min-h-[40px] text-xs font-semibold transition-colors whitespace-nowrap"
                [class]="selectedCategory() === cat.key ? 'bg-[#0B5FFF] text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'"
              >
                {{ cat.label }}
              </button>
            }

            <button
              type="button"
              (click)="toggleIncludeInactive()"
              class="rounded-xl border px-3 py-2 min-h-[40px] text-xs font-medium transition-colors whitespace-nowrap"
              [class]="showInactive() ? 'border-[#0B5FFF] bg-[#0B5FFF]/10 text-[#0B5FFF]' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'"
            >
              {{ showInactive() ? 'Inactifs affichés' : 'Voir inactifs' }}
            </button>
          </div>
        </div>

        @if (filteredProducts().length === 0) {
          <app-empty-state
            icon="inventory_2"
            title="Aucun produit trouvé"
            description="Ajoutez un premier produit de gaz butane ou d'eau, ou élargissez vos critères de filtre."
            actionLabel="Ajouter un produit"
            (action)="openCreateModal()"
          />
        } @else {
          <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-4">
            @for (p of filteredProducts(); track p.id) {
              <div
                class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-4 transition-colors"
                [class.opacity-65]="!p.is_active"
              >
                <div class="flex items-start justify-between gap-3">
                  <div class="flex items-start gap-3 min-w-0">
                    <app-product-pictogram [category]="p.category" />
                    <div class="min-w-0">
                      <div class="flex items-center gap-1.5 flex-wrap">
                        <h3 class="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {{ p.name }}
                        </h3>
                        @if (!p.is_active) {
                          <app-status-badge label="Inactif" tone="neutral" />
                        } @else if (p.qty_full <= p.low_stock_threshold) {
                          <app-status-badge label="Stock bas" tone="warning" />
                        }
                      </div>
                      <div class="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        {{ categoryLabel(p.category) }}
                        @if (p.brand) { · {{ p.brand }} }
                        @if (p.size) { · {{ p.size }} }
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    (click)="toggleFavorite(p)"
                    [attr.aria-label]="p.is_favorite ? 'Retirer des favoris' : 'Mettre en favori'"
                    class="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                    [class]="p.is_favorite ? 'text-[#F59E0B]' : 'text-slate-300 dark:text-slate-600'"
                  >
                    <mat-icon class="!text-[20px] !w-[20px] !h-[20px]">
                      {{ p.is_favorite ? 'star' : 'star_border' }}
                    </mat-icon>
                  </button>
                </div>

                <!-- Pricing & Margin Breakdown -->
                <div class="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-100 dark:border-slate-800/80 p-3">
                  <div>
                    <div class="text-[11px] text-slate-500 dark:text-slate-400">Prix vente</div>
                    <app-money-text [amount]="p.sale_price" size="sm" tone="primary" [bold]="true" />
                  </div>
                  @if (canViewCosts()) {
                    <div>
                      <div class="text-[11px] text-slate-500 dark:text-slate-400">Coût achat</div>
                      <app-money-text [amount]="p.cost_price" size="sm" tone="muted" />
                    </div>
                    <div>
                      <div class="text-[11px] text-slate-500 dark:text-slate-400">Marge unitaire</div>
                      <app-money-text
                        [amount]="p.sale_price - p.cost_price"
                        size="sm"
                        [tone]="p.sale_price - p.cost_price >= 0 ? 'success' : 'danger'"
                      />
                    </div>
                  } @else {
                    <div class="col-span-2">
                      <div class="text-[11px] text-slate-500 dark:text-slate-400">Consigne</div>
                      @if (p.is_returnable) {
                        <app-money-text [amount]="p.deposit_amount" size="sm" tone="warning" />
                      } @else {
                        <span class="text-xs text-slate-400">Non consigné</span>
                      }
                    </div>
                  }
                </div>

                <!-- Stock & Actions -->
                <div class="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 border-t border-slate-100 dark:border-slate-800 pt-3">
                  <div class="flex items-center gap-3 font-mono tabular-nums">
                    <span>Pleines : <strong>{{ p.qty_full }}</strong></span>
                    @if (p.is_returnable) {
                      <span>Vides : <strong>{{ p.qty_empty }}</strong></span>
                      <span class="hidden sm:inline text-slate-400">Consigne {{ formatMoney(p.deposit_amount) }}</span>
                    }
                  </div>
                  <div class="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      (click)="openEditModal(p)"
                      aria-label="Modifier le produit"
                      class="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">edit</mat-icon>
                    </button>
                    <button
                      type="button"
                      (click)="requestArchive(p)"
                      aria-label="Archiver le produit"
                      class="p-2 rounded-lg text-slate-400 hover:text-[#DC2626] hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">delete_outline</mat-icon>
                    </button>
                  </div>
                </div>
              </div>
            }
          </div>
        }
      }

      <!-- Create / Edit Product Modal -->
      @if (modalOpen()) {
        <div
          class="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          [attr.aria-label]="editingProduct() ? 'Modifier le produit' : 'Nouveau produit'"
        >
          <button
            type="button"
            aria-label="Fermer la fenêtre produit"
            (click)="modalOpen.set(false)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>

          <div class="relative z-10 w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4">
            <div class="flex items-center justify-between">
              <h2 class="text-lg font-bold text-slate-900 dark:text-slate-100">
                {{ editingProduct() ? 'Modifier le produit' : 'Ajouter un produit' }}
              </h2>
              <button
                type="button"
                (click)="modalOpen.set(false)"
                aria-label="Fermer"
                class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <mat-icon>close</mat-icon>
              </button>
            </div>

            <form [formGroup]="productForm" (ngSubmit)="saveProduct()" class="space-y-4">
              <div>
                <label for="prod-name" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Nom du produit *
                </label>
                <input
                  id="prod-name"
                  type="text"
                  formControlName="name"
                  placeholder="Ex. Gaz Petro Ivoire 12,5 kg"
                  class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 min-h-[44px] text-sm"
                />
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label for="prod-cat" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Catégorie
                  </label>
                  <select
                    id="prod-cat"
                    formControlName="category"
                    class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-h-[44px] text-sm"
                  >
                    <option value="gas">Gaz butane</option>
                    <option value="water">Eau</option>
                    <option value="accessory">Accessoire</option>
                  </select>
                </div>
                <div>
                  <label for="prod-brand" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Marque
                  </label>
                  <input
                    id="prod-brand"
                    type="text"
                    formControlName="brand"
                    placeholder="Petro Ivoire, Total..."
                    class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-h-[44px] text-sm"
                  />
                </div>
                <div>
                  <label for="prod-size" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Format
                  </label>
                  <input
                    id="prod-size"
                    type="text"
                    formControlName="size"
                    placeholder="6 kg, 12,5 kg, 20 L"
                    class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-h-[44px] text-sm"
                  />
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label for="prod-sale-price" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Prix vente (FCFA) *
                  </label>
                  <input
                    id="prod-sale-price"
                    type="number"
                    min="0"
                    formControlName="sale_price"
                    class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-h-[44px] text-sm font-mono"
                  />
                </div>
                <div>
                  <label for="prod-cost-price" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Coût achat (FCFA)
                  </label>
                  <input
                    id="prod-cost-price"
                    type="number"
                    min="0"
                    formControlName="cost_price"
                    class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-h-[44px] text-sm font-mono"
                  />
                </div>
                <div>
                  <label for="prod-deposit" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Consigne (FCFA)
                  </label>
                  <input
                    id="prod-deposit"
                    type="number"
                    min="0"
                    formControlName="deposit_amount"
                    class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-h-[44px] text-sm font-mono"
                  />
                </div>
              </div>

              @if (!editingProduct()) {
                <div class="grid grid-cols-3 gap-3">
                  <div>
                    <label for="prod-qty-full" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Stock plein initial
                    </label>
                    <input
                      id="prod-qty-full"
                      type="number"
                      min="0"
                      formControlName="qty_full"
                      class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-h-[44px] text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label for="prod-qty-empty" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Vides initiales
                    </label>
                    <input
                      id="prod-qty-empty"
                      type="number"
                      min="0"
                      formControlName="qty_empty"
                      class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-h-[44px] text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label for="prod-threshold" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Seuil alerte
                    </label>
                    <input
                      id="prod-threshold"
                      type="number"
                      min="1"
                      formControlName="low_stock_threshold"
                      class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-h-[44px] text-sm font-mono"
                    />
                  </div>
                </div>
              } @else {
                <div>
                  <label for="prod-threshold-edit" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Seuil d'alerte stock bas
                  </label>
                  <input
                    id="prod-threshold-edit"
                    type="number"
                    min="1"
                    formControlName="low_stock_threshold"
                    class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-h-[44px] text-sm font-mono"
                  />
                </div>
              }

              <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <label class="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input type="checkbox" formControlName="is_returnable" class="w-4 h-4 rounded text-[#0B5FFF]" />
                  <span>Emballage consigné</span>
                </label>
                <label class="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input type="checkbox" formControlName="is_favorite" class="w-4 h-4 rounded text-[#0B5FFF]" />
                  <span>Favori vente rapide</span>
                </label>
                @if (editingProduct()) {
                  <label class="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input type="checkbox" formControlName="is_active" class="w-4 h-4 rounded text-[#0B5FFF]" />
                    <span>Produit actif</span>
                  </label>
                }
              </div>

              <div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
                <button
                  type="button"
                  (click)="modalOpen.set(false)"
                  class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm font-medium"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  [disabled]="saving() || productForm.invalid"
                  class="rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm disabled:opacity-50"
                >
                  {{ saving() ? 'Enregistrement...' : editingProduct() ? 'Enregistrer' : 'Créer le produit' }}
                </button>
              </div>
            </form>
          </div>
        </div>
      }

      <!-- Archive Soft-Delete Confirmation -->
      <app-confirm-dialog
        [open]="!!archiveTarget()"
        title="Archiver ce produit ?"
        [message]="archiveMessage()"
        confirmLabel="Archiver le produit"
        [busy]="archiving()"
        (cancelled)="archiveTarget.set(null)"
        (confirmed)="confirmArchive()"
      />
    </div>
  `,
})
export class ProductsPage {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);

  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly products = signal<Product[]>([]);
  readonly selectedCategory = signal<'all' | ProductCategory>('all');
  readonly showInactive = signal(false);
  readonly searchCtrl = new FormControl('', {nonNullable: true});
  readonly searchQuery = signal('');

  readonly modalOpen = signal(false);
  readonly editingProduct = signal<Product | null>(null);
  readonly saving = signal(false);

  readonly archiveTarget = signal<Product | null>(null);
  readonly archiving = signal(false);

  readonly categoryTabs: {key: 'all' | ProductCategory; label: string}[] = [
    {key: 'all', label: 'Tous'},
    {key: 'gas', label: 'Gaz butane'},
    {key: 'water', label: 'Eau'},
    {key: 'accessory', label: 'Accessoires'},
  ];

  readonly productForm = new FormGroup({
    name: new FormControl('', {nonNullable: true, validators: [Validators.required, Validators.minLength(2)]}),
    category: new FormControl<ProductCategory>('gas', {nonNullable: true}),
    brand: new FormControl('', {nonNullable: true}),
    size: new FormControl('', {nonNullable: true}),
    sale_price: new FormControl(2000, {nonNullable: true, validators: [Validators.min(0)]}),
    cost_price: new FormControl(1700, {nonNullable: true, validators: [Validators.min(0)]}),
    deposit_amount: new FormControl(12000, {nonNullable: true, validators: [Validators.min(0)]}),
    qty_full: new FormControl(10, {nonNullable: true, validators: [Validators.min(0)]}),
    qty_empty: new FormControl(0, {nonNullable: true, validators: [Validators.min(0)]}),
    low_stock_threshold: new FormControl(5, {nonNullable: true, validators: [Validators.min(1)]}),
    is_returnable: new FormControl(true, {nonNullable: true}),
    is_favorite: new FormControl(true, {nonNullable: true}),
    is_active: new FormControl(true, {nonNullable: true}),
  });

  readonly canViewCosts = computed(() => this.auth.can('view_costs_profits'));
  readonly activeCount = computed(() => this.products().filter((p) => p.is_active).length);
  readonly favoriteCount = computed(() => this.products().filter((p) => p.is_favorite && p.is_active).length);
  readonly returnableCount = computed(() => this.products().filter((p) => p.is_returnable && p.is_active).length);
  readonly totalFullStock = computed(() =>
    this.products().filter((p) => p.is_active).reduce((acc, p) => acc + p.qty_full, 0),
  );
  readonly lowStockCount = computed(() =>
    this.products().filter((p) => p.is_active && p.qty_full <= p.low_stock_threshold).length,
  );

  readonly filteredProducts = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const cat = this.selectedCategory();
    return this.products().filter((p) => {
      if (cat !== 'all' && p.category !== cat) return false;
      if (!q) return true;
      return `${p.name} ${p.brand} ${p.size}`.toLowerCase().includes(q);
    });
  });

  readonly archiveMessage = computed(() => {
    const target = this.archiveTarget();
    if (!target) return '';
    return `Le produit "${target.name}" sera archivé (suppression logique) sans affecter l'historique des ventes passées.`;
  });

  constructor() {
    this.searchCtrl.valueChanges.subscribe((v) => this.searchQuery.set(v));
    void this.loadProducts();
  }

  formatMoney(v: number): string {
    return formatFCFA(v);
  }

  categoryLabel(cat: ProductCategory): string {
    switch (cat) {
      case 'gas':
        return 'Gaz butane';
      case 'water':
        return 'Eau';
      default:
        return 'Accessoire';
    }
  }

  async loadProducts(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const qs = this.showInactive() ? '?include_inactive=true' : '';
      const res = await this.api.get<{items: Product[]}>(`/products${qs}`);
      this.products.set(res.items);
    } catch (err: unknown) {
      this.errorMsg.set(
        (err as {error?: {message?: string}})?.error?.message ||
          'Impossible de charger le catalogue des produits.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  toggleIncludeInactive(): void {
    this.showInactive.update((v) => !v);
    void this.loadProducts();
  }

  openCreateModal(): void {
    this.editingProduct.set(null);
    this.productForm.reset({
      name: '',
      category: 'gas',
      brand: '',
      size: '',
      sale_price: 2000,
      cost_price: 1700,
      deposit_amount: 12000,
      qty_full: 10,
      qty_empty: 0,
      low_stock_threshold: 5,
      is_returnable: true,
      is_favorite: true,
      is_active: true,
    });
    this.modalOpen.set(true);
  }

  openEditModal(product: Product): void {
    this.editingProduct.set(product);
    this.productForm.reset({
      name: product.name,
      category: product.category,
      brand: product.brand,
      size: product.size,
      sale_price: product.sale_price,
      cost_price: product.cost_price,
      deposit_amount: product.deposit_amount,
      qty_full: product.qty_full,
      qty_empty: product.qty_empty,
      low_stock_threshold: product.low_stock_threshold,
      is_returnable: product.is_returnable,
      is_favorite: product.is_favorite,
      is_active: product.is_active,
    });
    this.modalOpen.set(true);
  }

  async saveProduct(): Promise<void> {
    if (this.productForm.invalid) return;
    this.saving.set(true);
    const val = this.productForm.getRawValue();
    const editing = this.editingProduct();
    try {
      if (editing) {
        await this.api.patch(`/products/${editing.id}`, {
          name: val.name,
          category: val.category,
          brand: val.brand,
          size: val.size,
          sale_price: val.sale_price,
          cost_price: val.cost_price,
          deposit_amount: val.deposit_amount,
          low_stock_threshold: val.low_stock_threshold,
          is_returnable: val.is_returnable,
          is_favorite: val.is_favorite,
          is_active: val.is_active,
        });
        this.toast.success('Produit mis à jour avec succès');
      } else {
        await this.api.post('/products', val);
        this.toast.success('Produit ajouté au catalogue');
      }
      this.modalOpen.set(false);
      await this.loadProducts();
    } catch (err: unknown) {
      this.toast.error(
        (err as {error?: {message?: string}})?.error?.message ||
          'Erreur lors de l\'enregistrement du produit.',
      );
    } finally {
      this.saving.set(false);
    }
  }

  async toggleFavorite(product: Product): Promise<void> {
    try {
      await this.api.patch(`/products/${product.id}`, {is_favorite: !product.is_favorite});
      this.products.update((items) =>
        items.map((item) =>
          item.id === product.id ? {...item, is_favorite: !item.is_favorite} : item,
        ),
      );
    } catch {
      this.toast.error('Impossible de modifier le favori.');
    }
  }

  requestArchive(product: Product): void {
    this.archiveTarget.set(product);
  }

  async confirmArchive(): Promise<void> {
    const target = this.archiveTarget();
    if (!target) return;
    this.archiving.set(true);
    try {
      await this.api.delete(`/products/${target.id}`);
      this.toast.success(`"${target.name}" archivé`);
      this.archiveTarget.set(null);
      await this.loadProducts();
    } catch (err: unknown) {
      this.toast.error(
        (err as {error?: {message?: string}})?.error?.message ||
          'Impossible d\'archiver ce produit.',
      );
    } finally {
      this.archiving.set(false);
    }
  }
}
