import {ChangeDetectionStrategy, Component, OnInit, computed, inject, signal} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {formatDateTimeCI, formatFCFA, getAbidjanDateKey} from '../../core/domain/format';
import {Expense, ExpenseCategory, PaymentMethod} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';
import {ToastService} from '../../core/services/toast';
import {ConfirmDialog} from '../../shared/components/confirm-dialog';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {MoneyText} from '../../shared/components/money-text';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatCard} from '../../shared/components/stat-card';

@Component({
  selector: 'app-expenses-page',
  imports: [
    ReactiveFormsModule,
    MatIconModule,
    SkeletonLoader,
    ErrorState,
    EmptyState,
    ConfirmDialog,
    StatCard,
    MoneyText,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Dépenses</h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            Suivi des charges opérationnelles déduites du bénéfice net
          </p>
        </div>
        <button
          type="button"
          (click)="createOpen.set(true)"
          class="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white text-sm font-semibold px-4 py-2.5 min-h-[44px]"
        >
          <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">add</mat-icon>
          <span>Nouvelle dépense</span>
        </button>
      </div>

      @if (!loading() && !errorMsg()) {
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <app-stat-card
            label="Total affiché"
            [value]="fcfa(filteredTotal())"
            [subtext]="filteredExpenses().length + ' dépense(s)'"
            icon="payments"
            valueClass="text-[#DC2626] dark:text-[#F87171]"
          />
          <app-stat-card
            label="Dépenses du jour"
            [value]="fcfa(todayExpenses())"
            subtext="Impact direct sur la caisse & bénéfice"
            icon="today"
          />
          <app-stat-card
            label="Total global enregistré"
            [value]="fcfa(totalExpenses())"
            [subtext]="expenses().length + ' écriture(s) active(s)'"
            icon="receipt_long"
          />
        </div>

        <!-- Category Filters & Search -->
        <div class="flex flex-col sm:flex-row gap-2.5 sm:items-center justify-between">
          <div class="flex flex-wrap gap-1.5">
            <button
              type="button"
              (click)="categoryFilter.set('all')"
              class="px-3 py-1.5 rounded-xl text-xs font-semibold min-h-[36px] border transition-colors"
              [class]="categoryFilter() === 'all' ? 'bg-[#0B5FFF] text-white border-[#0B5FFF]' : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'"
            >
              Toutes
            </button>
            @for (c of categories; track c) {
              <button
                type="button"
                (click)="categoryFilter.set(c)"
                class="px-3 py-1.5 rounded-xl text-xs font-semibold min-h-[36px] border capitalize transition-colors"
                [class]="categoryFilter() === c ? 'bg-[#0B5FFF] text-white border-[#0B5FFF]' : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'"
              >
                {{ c }}
              </button>
            }
          </div>

          <input
            type="search"
            [formControl]="searchCtrl"
            aria-label="Rechercher une dépense"
            placeholder="Rechercher une note..."
            class="w-full sm:w-56 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 min-h-[40px] text-xs"
          />
        </div>
      }

      @if (loading()) {
        <app-skeleton-loader mode="list" [count]="5" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadExpenses()" />
      } @else if (expenses().length === 0) {
        <app-empty-state
          icon="payments"
          title="Aucune dépense enregistrée"
          description="Saisissez vos charges (carburant, loyer, électricité, salaires, entretien) pour calculer le bénéfice net réel."
          actionLabel="Ajouter une dépense"
          (action)="createOpen.set(true)"
        />
      } @else if (filteredExpenses().length === 0) {
        <app-empty-state
          icon="filter_list_off"
          title="Aucune dépense trouvée"
          description="Modifiez la catégorie ou le mot-clé de recherche."
          actionLabel="Réinitialiser les filtres"
          (action)="resetFilters()"
        />
      } @else {
        <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
          @for (e of filteredExpenses(); track e.id) {
            <div class="p-4 flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="text-sm font-semibold text-slate-900 dark:text-slate-100 capitalize">
                  {{ e.category }} · {{ e.note || 'Sans note' }}
                </div>
                <div class="text-xs text-slate-500 mt-0.5">
                  {{ formatDateTime(e.date) }} · {{ methodLabel(e.method) }} · {{ e.recorded_by }}
                </div>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <app-money-text [amount]="-e.amount" tone="danger" size="sm" [bold]="true" />
                <button
                  type="button"
                  (click)="deleteTarget.set(e)"
                  aria-label="Archiver cette dépense"
                  class="p-2 rounded-lg text-slate-400 hover:text-[#DC2626] hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">delete_outline</mat-icon>
                </button>
              </div>
            </div>
          }
        </div>
      }

      @if (createOpen()) {
        <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Fermer la fenêtre"
            (click)="createOpen.set(false)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <form
            [formGroup]="form"
            (ngSubmit)="submitExpense()"
            class="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3.5"
          >
            <h3 class="text-base font-bold">Nouvelle dépense</h3>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label for="expense-category-select" class="block text-xs font-medium mb-1">Catégorie</label>
                <select id="expense-category-select" formControlName="category" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-h-[44px] text-sm">
                  @for (c of categories; track c) {
                    <option [value]="c" class="capitalize">{{ c }}</option>
                  }
                </select>
              </div>
              <div>
                <label for="expense-method-select" class="block text-xs font-medium mb-1">Mode de paiement</label>
                <select id="expense-method-select" formControlName="method" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-h-[44px] text-sm">
                  <option value="cash">Espèces (caisse)</option>
                  <option value="mobile_money">Mobile Money</option>
                  <option value="bank">Banque</option>
                </select>
              </div>
            </div>
            <div>
              <label for="expense-amount-input" class="block text-xs font-medium mb-1">Montant (FCFA) *</label>
              <input id="expense-amount-input" type="number" min="1" formControlName="amount" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm font-mono bg-transparent" />
            </div>
            <div>
              <label for="expense-note-input" class="block text-xs font-medium mb-1">Description / note</label>
              <input id="expense-note-input" type="text" formControlName="note" placeholder="Ex. carburant tricycle" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
            </div>
            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="createOpen.set(false)" class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm">Annuler</button>
              <button type="submit" [disabled]="saving() || form.invalid" class="rounded-xl bg-[#0B5FFF] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm disabled:opacity-50">
                {{ saving() ? 'Enregistrement...' : 'Enregistrer' }}
              </button>
            </div>
          </form>
        </div>
      }

      <app-confirm-dialog
        [open]="!!deleteTarget()"
        title="Archiver cette dépense"
        message="La dépense sera masquée des calculs (archivage logique traçable dans le journal)."
        confirmLabel="Archiver"
        (cancelled)="deleteTarget.set(null)"
        (confirmed)="confirmDelete()"
      />
    </div>
  `,
})
export class ExpensesPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);

  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly saving = signal(false);
  readonly expenses = signal<Expense[]>([]);
  readonly createOpen = signal(false);
  readonly deleteTarget = signal<Expense | null>(null);
  readonly categoryFilter = signal<'all' | ExpenseCategory>('all');
  readonly searchQuery = signal('');
  readonly searchCtrl = new FormControl('', {nonNullable: true});

  readonly categories: ExpenseCategory[] = [
    'carburant',
    'transport',
    'loyer',
    'électricité',
    'salaire',
    'entretien',
    'autre',
  ];

  readonly form = new FormGroup({
    category: new FormControl<ExpenseCategory>('carburant', {nonNullable: true}),
    method: new FormControl<PaymentMethod>('cash', {nonNullable: true}),
    amount: new FormControl(5000, {nonNullable: true, validators: [Validators.required, Validators.min(1)]}),
    note: new FormControl('', {nonNullable: true}),
  });

  readonly filteredExpenses = computed(() => {
    const cat = this.categoryFilter();
    const q = this.searchQuery().trim().toLowerCase();
    return this.expenses().filter((e) => {
      if (cat !== 'all' && e.category !== cat) return false;
      if (q && !e.note.toLowerCase().includes(q) && !e.category.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  });

  readonly totalExpenses = computed(() =>
    this.expenses().reduce((acc, e) => acc + e.amount, 0),
  );

  readonly filteredTotal = computed(() =>
    this.filteredExpenses().reduce((acc, e) => acc + e.amount, 0),
  );

  readonly todayExpenses = computed(() => {
    const today = getAbidjanDateKey();
    return this.expenses()
      .filter((e) => getAbidjanDateKey(e.date) === today)
      .reduce((acc, e) => acc + e.amount, 0);
  });

  constructor() {
    this.searchCtrl.valueChanges.subscribe((v) => this.searchQuery.set(v));
  }

  ngOnInit(): void {
    void this.loadExpenses();
  }

  resetFilters(): void {
    this.categoryFilter.set('all');
    this.searchCtrl.setValue('');
  }

  async loadExpenses(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const res = await this.api.get<{items: Expense[]}>('/expenses');
      this.expenses.set(res.items);
    } catch (err) {
      this.errorMsg.set(
        err instanceof AppApiError ? err.message : 'Erreur lors du chargement des dépenses.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  async submitExpense(): Promise<void> {
    if (this.form.invalid || this.saving()) return;
    this.saving.set(true);
    try {
      await this.api.post('/expenses', this.form.getRawValue());
      this.toast.success('Dépense enregistrée');
      this.createOpen.set(false);
      this.form.reset({category: 'carburant', method: 'cash', amount: 5000, note: ''});
      void this.loadExpenses();
    } catch (err) {
      this.toast.error('Erreur', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.saving.set(false);
    }
  }

  async confirmDelete(): Promise<void> {
    const t = this.deleteTarget();
    if (!t) return;
    try {
      await this.api.delete(`/expenses/${t.id}`);
      this.toast.info('Dépense archivée');
      this.deleteTarget.set(null);
      void this.loadExpenses();
    } catch (err) {
      this.toast.error('Erreur', err instanceof Error ? err.message : "Impossible d'archiver.");
    }
  }

  methodLabel(m: PaymentMethod): string {
    switch (m) {
      case 'cash':
        return 'Espèces';
      case 'mobile_money':
        return 'Mobile Money';
      case 'bank':
        return 'Banque';
      default:
        return 'Autre';
    }
  }

  fcfa(v: number): string {
    return formatFCFA(v);
  }

  formatDateTime(iso: string): string {
    return formatDateTimeCI(iso);
  }
}
