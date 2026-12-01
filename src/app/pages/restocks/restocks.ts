import {ChangeDetectionStrategy, Component, OnInit, computed, inject, signal} from '@angular/core';
import {FormArray, FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {formatDateTimeCI, formatFCFA} from '../../core/domain/format';
import {Product, Restock, Supplier} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';
import {AuthService} from '../../core/services/auth';
import {ToastService} from '../../core/services/toast';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {MoneyText} from '../../shared/components/money-text';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatCard} from '../../shared/components/stat-card';
import {StatusBadge} from '../../shared/components/status-badge';

@Component({
  selector: 'app-restocks-page',
  imports: [
    ReactiveFormsModule,
    MatIconModule,
    SkeletonLoader,
    ErrorState,
    EmptyState,
    StatusBadge,
    StatCard,
    MoneyText,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Approvisionnements & fournisseurs
          </h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            Réception des bouteilles pleines, renvoi des vides et coût moyen pondéré
          </p>
        </div>
        @if (auth.can('manage_restocks')) {
          <div class="flex gap-2">
            <button
              type="button"
              (click)="supplierModalOpen.set(true)"
              class="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 min-h-[44px] text-xs sm:text-sm font-semibold"
            >
              + Fournisseur
            </button>
            <button
              type="button"
              (click)="openRestockModal()"
              class="rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white px-4 py-2.5 min-h-[44px] text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5"
            >
              <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">local_mall</mat-icon>
              <span>Réceptionner un stock</span>
            </button>
          </div>
        }
      </div>

      @if (!loading() && !errorMsg()) {
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <app-stat-card
            label="Approvisionnements"
            [value]="String(restocks().length)"
            [subtext]="suppliers().length + ' fournisseur(s) actif(s)'"
            icon="local_mall"
          />
          <app-stat-card
            label="Dette fournisseurs"
            [value]="fcfa(totalSupplierDebt())"
            subtext="Solde restant à régler"
            icon="account_balance"
            [valueClass]="totalSupplierDebt() > 0 ? 'text-[#D95B00] dark:text-[#FF9248]' : 'text-[#16A34A] dark:text-[#4ADE80]'"
          />
          <app-stat-card
            label="Volume achats reçus"
            [value]="fcfa(totalRestocksCost())"
            subtext="Coût total approvisionnements"
            icon="inventory"
          />
        </div>
      }

      @if (loading()) {
        <app-skeleton-loader mode="list" [count]="4" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadData()" />
      } @else {
        <!-- Suppliers Strip -->
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          @for (s of suppliers(); track s.id) {
            <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="text-sm font-bold text-slate-900 dark:text-white truncate">{{ s.name }}</div>
                <div class="text-xs text-slate-500">{{ s.phone || 'Sans téléphone' }}</div>
              </div>
              <div class="text-right space-y-1 shrink-0">
                <div class="text-[11px] text-slate-500">Solde dû</div>
                <div>
                  <app-money-text
                    [amount]="s.balance_owed"
                    size="sm"
                    [bold]="true"
                    [tone]="s.balance_owed > 0 ? 'warning' : 'success'"
                  />
                </div>
                @if (s.balance_owed > 0 && auth.can('manage_restocks')) {
                  <button
                    type="button"
                    (click)="openPaySupplier(s)"
                    class="inline-flex items-center gap-1 rounded-lg bg-[#0B5FFF]/10 text-[#0B5FFF] px-2.5 py-1 text-[11px] font-semibold hover:bg-[#0B5FFF]/20"
                  >
                    Régler
                  </button>
                }
              </div>
            </div>
          }
        </div>

        @if (restocks().length === 0) {
          <app-empty-state
            icon="local_mall"
            title="Aucun approvisionnement enregistré"
            description="Enregistrez une réception fournisseur pour mettre à jour votre stock plein et votre stock vide."
            actionLabel="Réceptionner un stock"
            (action)="openRestockModal()"
          />
        } @else {
          <div class="space-y-3">
            @for (r of restocks(); track r.id) {
              <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5">
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <div class="text-sm font-bold text-slate-900 dark:text-white">{{ r.supplier_name }}</div>
                    <div class="text-xs text-slate-500">{{ formatDateTime(r.date) }} · Payé : <app-money-text [amount]="r.paid_amount" size="xs" tone="muted" /></div>
                  </div>
                  <div class="text-right">
                    <div><app-money-text [amount]="r.total_cost" size="sm" [bold]="true" /></div>
                    <app-status-badge label="Reçu" tone="success" />
                  </div>
                </div>
                <div class="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  @for (it of r.items; track it.product_id) {
                    <div class="py-1.5 flex justify-between gap-2">
                      <span>{{ it.product_name }}</span>
                      <span class="font-mono">+{{ it.qty_full_received }} pleines · −{{ it.qty_empty_sent }} vides · {{ fcfa(it.unit_cost) }}/u</span>
                    </div>
                  }
                </div>
              </div>
            }
          </div>
        }
      }

      <!-- Restock Modal -->
      @if (restockOpen()) {
        <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Fermer la fenêtre"
            (click)="restockOpen.set(false)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <form
            [formGroup]="restockForm"
            (ngSubmit)="submitRestock()"
            class="relative z-10 w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 max-h-[88vh] overflow-y-auto"
          >
            <h3 class="text-base font-bold">Réception d'approvisionnement</h3>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label for="restock-supplier-select" class="block text-xs font-medium mb-1">Fournisseur *</label>
                <select id="restock-supplier-select" formControlName="supplier_id" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-h-[44px] text-sm">
                  @for (s of suppliers(); track s.id) {
                    <option [value]="s.id">{{ s.name }}</option>
                  }
                </select>
              </div>
              <div>
                <label for="restock-paid-input" class="block text-xs font-medium mb-1">Montant payé (FCFA)</label>
                <input id="restock-paid-input" type="number" min="0" formControlName="paid_amount" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2.5 min-h-[44px] text-sm font-mono bg-transparent" />
              </div>
            </div>

            <div class="space-y-2">
              <div class="flex items-center justify-between">
                <span class="text-xs font-semibold text-slate-600 dark:text-slate-300">Lignes reçues</span>
                <button type="button" (click)="addItemRow()" class="text-xs font-semibold text-[#0B5FFF]">+ Ajouter ligne</button>
              </div>
              @for (row of itemRows.controls; track $index) {
                <div [formGroup]="row" class="grid grid-cols-12 gap-2 items-end border border-slate-200 dark:border-slate-800 rounded-xl p-2.5">
                  <div class="col-span-12 sm:col-span-4">
                    <label [for]="'restock-prod-' + $index" class="block text-[10px] text-slate-500">Produit</label>
                    <select
                      [id]="'restock-prod-' + $index"
                      formControlName="product_id"
                      (change)="onProductChange($index)"
                      class="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-2 py-1.5 text-xs bg-white dark:bg-slate-950"
                    >
                      @for (p of products(); track p.id) {
                        <option [value]="p.id">{{ p.name }}</option>
                      }
                    </select>
                  </div>
                  <div class="col-span-4 sm:col-span-2">
                    <label [for]="'restock-full-' + $index" class="block text-[10px] text-slate-500">Pleines +</label>
                    <input [id]="'restock-full-' + $index" type="number" min="1" formControlName="qty_full_received" class="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-2 py-1.5 text-xs font-mono bg-transparent" />
                  </div>
                  <div class="col-span-4 sm:col-span-2">
                    <label [for]="'restock-empty-' + $index" class="block text-[10px] text-slate-500">Vides −</label>
                    <input [id]="'restock-empty-' + $index" type="number" min="0" formControlName="qty_empty_sent" class="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-2 py-1.5 text-xs font-mono bg-transparent" />
                  </div>
                  <div class="col-span-3">
                    <label [for]="'restock-cost-' + $index" class="block text-[10px] text-slate-500">Coût u. FCFA</label>
                    <input [id]="'restock-cost-' + $index" type="number" min="0" formControlName="unit_cost" class="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-2 py-1.5 text-xs font-mono bg-transparent" />
                  </div>
                  <div class="col-span-1 flex justify-end">
                    @if (itemRows.length > 1) {
                      <button
                        type="button"
                        (click)="removeItemRow($index)"
                        aria-label="Retirer cette ligne"
                        class="p-1.5 rounded-lg text-slate-400 hover:text-[#DC2626]"
                      >
                        <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">close</mat-icon>
                      </button>
                    }
                  </div>
                </div>
              }
            </div>

            <div class="rounded-xl bg-slate-50 dark:bg-slate-800/60 px-4 py-2.5 flex items-center justify-between text-xs">
              <span class="text-slate-600 dark:text-slate-300 font-medium">Coût total estimé</span>
              <app-money-text [amount]="restockEstimate()" size="md" [bold]="true" />
            </div>

            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="restockOpen.set(false)" class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm">Annuler</button>
              <button type="submit" [disabled]="saving()" class="rounded-xl bg-[#0B5FFF] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm disabled:opacity-50">
                {{ saving() ? 'Enregistrement...' : 'Valider la réception' }}
              </button>
            </div>
          </form>
        </div>
      }

      <!-- Supplier Modal -->
      @if (supplierModalOpen()) {
        <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Fermer la fenêtre"
            (click)="supplierModalOpen.set(false)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <form
            [formGroup]="supplierForm"
            (ngSubmit)="submitSupplier()"
            class="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3.5"
          >
            <h3 class="text-base font-bold">Nouveau fournisseur</h3>
            <div>
              <label for="sup-name" class="block text-xs font-medium mb-1">Nom du fournisseur *</label>
              <input id="sup-name" type="text" formControlName="name" placeholder="Ex. Petro Ivoire Centre" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
            </div>
            <div>
              <label for="sup-phone" class="block text-xs font-medium mb-1">Téléphone</label>
              <input id="sup-phone" type="tel" formControlName="phone" placeholder="+225 27 00 00 00 00" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
            </div>
            <div class="flex justify-end gap-2">
              <button type="button" (click)="supplierModalOpen.set(false)" class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm">Annuler</button>
              <button type="submit" [disabled]="saving() || supplierForm.invalid" class="rounded-xl bg-[#0B5FFF] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm disabled:opacity-50">Enregistrer</button>
            </div>
          </form>
        </div>
      }

      <!-- Pay Supplier Modal -->
      @if (paySupplierTarget()) {
        <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Fermer la fenêtre"
            (click)="paySupplierTarget.set(null)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <div class="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <h3 class="text-base font-bold">Régler {{ paySupplierTarget()!.name }}</h3>
            <p class="text-xs text-slate-500">
              Solde actuel dû : <app-money-text [amount]="paySupplierTarget()!.balance_owed" size="xs" tone="warning" [bold]="true" />
            </p>
            <div>
              <label for="sup-pay-amount" class="block text-xs font-medium mb-1">Montant réglé (FCFA) *</label>
              <input
                id="sup-pay-amount"
                type="number"
                min="1"
                [formControl]="paySupplierAmountCtrl"
                class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm font-mono font-bold bg-transparent"
              />
            </div>
            <div class="flex justify-end gap-2">
              <button type="button" (click)="paySupplierTarget.set(null)" class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm">Annuler</button>
              <button type="button" [disabled]="saving()" (click)="confirmPaySupplier()" class="rounded-xl bg-[#16A34A] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm disabled:opacity-50">
                {{ saving() ? 'Règlement...' : 'Confirmer le règlement' }}
              </button>
            </div>
          </div>
        </div>
      }
    </div>
  `,
})
export class RestocksPage implements OnInit {
  private readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);

  readonly String = String;
  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly saving = signal(false);
  readonly suppliers = signal<Supplier[]>([]);
  readonly restocks = signal<Restock[]>([]);
  readonly products = signal<Product[]>([]);
  readonly restockOpen = signal(false);
  readonly supplierModalOpen = signal(false);
  readonly paySupplierTarget = signal<Supplier | null>(null);
  readonly paySupplierAmountCtrl = new FormControl(0, {nonNullable: true, validators: [Validators.min(1)]});
  readonly restockEstimate = signal(0);

  readonly totalSupplierDebt = computed(() =>
    this.suppliers().reduce((acc, s) => acc + s.balance_owed, 0),
  );

  readonly totalRestocksCost = computed(() =>
    this.restocks().reduce((acc, r) => acc + r.total_cost, 0),
  );

  readonly supplierForm = new FormGroup({
    name: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    phone: new FormControl('', {nonNullable: true}),
  });

  readonly itemRows = new FormArray<
    FormGroup<{
      product_id: FormControl<string>;
      qty_full_received: FormControl<number>;
      qty_empty_sent: FormControl<number>;
      unit_cost: FormControl<number>;
    }>
  >([]);

  readonly restockForm = new FormGroup({
    supplier_id: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    paid_amount: new FormControl(0, {nonNullable: true}),
    items: this.itemRows,
  });

  constructor() {
    this.itemRows.valueChanges.subscribe(() => this.recomputeEstimate());
  }

  ngOnInit(): void {
    void this.loadData();
  }

  private recomputeEstimate(): void {
    const sum = this.itemRows.controls.reduce((acc, row) => {
      const val = row.getRawValue();
      return acc + Math.max(0, Number(val.qty_full_received) || 0) * Math.max(0, Number(val.unit_cost) || 0);
    }, 0);
    this.restockEstimate.set(Math.round(sum));
  }

  async loadData(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const [supRes, resRes, prodRes] = await Promise.all([
        this.api.get<{items: Supplier[]}>('/suppliers'),
        this.api.get<{items: Restock[]}>('/restocks'),
        this.api.get<{items: Product[]}>('/products'),
      ]);
      this.suppliers.set(supRes.items);
      this.restocks.set(resRes.items);
      this.products.set(prodRes.items);
    } catch (err) {
      this.errorMsg.set(
        err instanceof AppApiError ? err.message : 'Erreur lors du chargement des approvisionnements.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  openRestockModal(): void {
    this.itemRows.clear();
    this.addItemRow();
    const firstSup = this.suppliers()[0]?.id ?? '';
    this.restockForm.patchValue({supplier_id: firstSup, paid_amount: 0});
    this.recomputeEstimate();
    this.restockOpen.set(true);
  }

  addItemRow(): void {
    const firstProd = this.products()[0];
    this.itemRows.push(
      new FormGroup({
        product_id: new FormControl(firstProd?.id ?? '', {nonNullable: true}),
        qty_full_received: new FormControl(10, {nonNullable: true}),
        qty_empty_sent: new FormControl(0, {nonNullable: true}),
        unit_cost: new FormControl(firstProd?.cost_price ?? 1700, {nonNullable: true}),
      }),
    );
    this.recomputeEstimate();
  }

  removeItemRow(index: number): void {
    if (this.itemRows.length <= 1) return;
    this.itemRows.removeAt(index);
    this.recomputeEstimate();
  }

  onProductChange(index: number): void {
    const row = this.itemRows.at(index);
    if (!row) return;
    const prod = this.products().find((p) => p.id === row.controls.product_id.value);
    if (prod) {
      row.controls.unit_cost.setValue(prod.cost_price);
      this.recomputeEstimate();
    }
  }

  async submitRestock(): Promise<void> {
    if (this.restockForm.invalid || this.itemRows.length === 0 || this.saving()) return;
    this.saving.set(true);
    try {
      await this.api.post('/restocks', this.restockForm.getRawValue());
      this.toast.success('Approvisionnement enregistré', 'Stock et coût moyen pondéré mis à jour.');
      this.restockOpen.set(false);
      void this.loadData();
    } catch (err) {
      this.toast.error('Réception refusée', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.saving.set(false);
    }
  }

  async submitSupplier(): Promise<void> {
    if (this.supplierForm.invalid || this.saving()) return;
    this.saving.set(true);
    try {
      await this.api.post('/suppliers', this.supplierForm.getRawValue());
      this.toast.success('Fournisseur ajouté');
      this.supplierModalOpen.set(false);
      this.supplierForm.reset({name: '', phone: ''});
      void this.loadData();
    } catch (err) {
      this.toast.error('Erreur', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.saving.set(false);
    }
  }

  openPaySupplier(s: Supplier): void {
    this.paySupplierAmountCtrl.setValue(s.balance_owed);
    this.paySupplierTarget.set(s);
  }

  async confirmPaySupplier(): Promise<void> {
    const target = this.paySupplierTarget();
    const amount = Math.round(Number(this.paySupplierAmountCtrl.value) || 0);
    if (!target || amount <= 0 || this.saving()) return;
    this.saving.set(true);
    try {
      await this.api.post(`/suppliers/${target.id}/payments`, {amount});
      this.toast.success('Règlement enregistré', `${formatFCFA(amount)} versés à ${target.name}`);
      this.paySupplierTarget.set(null);
      void this.loadData();
    } catch (err) {
      this.toast.error('Erreur', err instanceof Error ? err.message : 'Règlement impossible.');
    } finally {
      this.saving.set(false);
    }
  }

  fcfa(v: number): string {
    return formatFCFA(v);
  }

  formatDateTime(iso: string): string {
    return formatDateTimeCI(iso);
  }
}
