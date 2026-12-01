import {ChangeDetectionStrategy, Component, OnInit, computed, inject, signal} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {formatDateTimeCI, formatFCFA} from '../../core/domain/format';
import {CashSession} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';
import {AuthService} from '../../core/services/auth';
import {ToastService} from '../../core/services/toast';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatusBadge} from '../../shared/components/status-badge';

@Component({
  selector: 'app-cash-page',
  imports: [ReactiveFormsModule, MatIconModule, SkeletonLoader, ErrorState, EmptyState, StatusBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-5">
      <div>
        <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Caisse & clôture
        </h1>
        <p class="text-sm text-slate-500 dark:text-slate-400">
          Fond de caisse, espèces attendues et contrôle d'écart chaque soir
        </p>
      </div>

      @if (loading()) {
        <app-skeleton-loader mode="cards" [count]="2" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadSessions()" />
      } @else {
        <!-- Active Open Session Card -->
        @if (openSession()) {
          <div class="rounded-2xl border border-[#0B5FFF]/30 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
            <div class="flex items-start justify-between gap-3">
              <div>
                <app-status-badge label="Session ouverte" tone="success" />
                <h2 class="text-lg font-bold mt-2">Caisse en cours</h2>
                <p class="text-xs text-slate-500">
                  Ouverte le {{ formatDateTime(openSession()!.opened_at) }} par {{ openSession()!.opened_by }}
                </p>
              </div>
              <div class="text-right">
                <div class="text-xs text-slate-500">Espèces attendues</div>
                <div class="text-2xl font-mono font-bold text-[#0B5FFF] tabular-nums">
                  {{ fcfa(openSession()!.expected_cash) }}
                </div>
                <div class="text-xs text-slate-500 mt-0.5">
                  Fond initial : {{ fcfa(openSession()!.opening_float) }}
                </div>
              </div>
            </div>

            <!-- Close Cash Session Form -->
            <form [formGroup]="closeForm" (ngSubmit)="submitClose()" class="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3">
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label for="cash-counted-input" class="block text-xs font-semibold mb-1">Espèces réellement comptées (FCFA) *</label>
                  <input
                    id="cash-counted-input"
                    type="number"
                    min="0"
                    formControlName="counted_cash"
                    class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm font-mono font-bold bg-transparent"
                  />
                </div>
                <div class="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3 flex flex-col justify-center">
                  <div class="text-xs text-slate-500">Écart calculé</div>
                  <div
                    class="text-base font-mono font-bold tabular-nums"
                    [class]="Math.abs(liveVariance()) > threshold() ? 'text-[#DC2626]' : 'text-[#16A34A]'"
                  >
                    {{ liveVariance() > 0 ? '+' : '' }}{{ fcfa(liveVariance()) }}
                  </div>
                </div>
              </div>

              <div>
                <label for="cash-close-note-input" class="block text-xs font-medium mb-1">
                  Note de clôture {{ Math.abs(liveVariance()) > threshold() ? '(obligatoire : écart > ' + fcfa(threshold()) + ')' : '(optionnelle)' }}
                </label>
                <input
                  id="cash-close-note-input"
                  type="text"
                  formControlName="note"
                  placeholder="Ex. monnaie rendue, erreur billet..."
                  class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent"
                />
              </div>

              <button
                type="submit"
                [disabled]="saving() || closeForm.invalid"
                class="rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white font-semibold px-5 py-2.5 min-h-[46px] text-sm"
              >
                {{ saving() ? 'Clôture...' : 'Clôturer et verrouiller la caisse' }}
              </button>
            </form>
          </div>
        } @else {
          <!-- Open New Cash Session -->
          <form [formGroup]="openForm" (ngSubmit)="submitOpen()" class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
            <h2 class="text-base font-bold">Ouvrir une nouvelle session de caisse</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label for="cash-open-float-input" class="block text-xs font-medium mb-1">Fond de caisse initial (FCFA)</label>
                <input id="cash-open-float-input" type="number" min="0" formControlName="opening_float" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm font-mono bg-transparent" />
              </div>
              <div>
                <label for="cash-open-note-input" class="block text-xs font-medium mb-1">Note d'ouverture</label>
                <input id="cash-open-note-input" type="text" formControlName="note" placeholder="Ouverture matinée" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
              </div>
            </div>
            <button type="submit" [disabled]="saving()" class="rounded-xl bg-[#16A34A] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm">
              Ouvrir la caisse
            </button>
          </form>
        }

        <!-- History -->
        <div class="space-y-3">
          <h2 class="text-base font-semibold">Historique des sessions</h2>
          @if (closedSessions().length === 0) {
            <app-empty-state
              icon="point_of_sale"
              title="Aucune session clôturée"
              description="Les clôtures de caisse quotidiennes apparaîtront ici avec le calcul des écarts."
            />
          } @else {
            <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
              @for (s of closedSessions(); track s.id) {
                <div class="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div class="text-sm font-semibold">
                      Clôturée le {{ formatDateTime(s.closed_at) }}
                    </div>
                    <div class="text-xs text-slate-500">
                      Ouverte par {{ s.opened_by }} · Clôturée par {{ s.closed_by }}
                      @if (s.note) {
                        <span> · {{ s.note }}</span>
                      }
                    </div>
                  </div>
                  <div class="flex items-center gap-4 text-xs font-mono">
                    <div>
                      <span class="text-slate-400">Attendu : </span>
                      <span>{{ fcfa(s.expected_cash) }}</span>
                    </div>
                    <div>
                      <span class="text-slate-400">Compté : </span>
                      <span class="font-bold">{{ fcfa(s.counted_cash ?? 0) }}</span>
                    </div>
                    <app-status-badge
                      [label]="'Écart ' + ((s.variance ?? 0) > 0 ? '+' : '') + fcfa(s.variance ?? 0)"
                      [tone]="Math.abs(s.variance ?? 0) > threshold() ? 'danger' : 'success'"
                    />
                  </div>
                </div>
              }
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class CashPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);

  readonly Math = Math;
  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly saving = signal(false);
  readonly sessions = signal<CashSession[]>([]);
  readonly countedSignal = signal(0);

  readonly threshold = computed(() => this.auth.depot()?.cash_variance_threshold ?? 2000);
  readonly openSession = computed(() => this.sessions().find((s) => s.status === 'open') ?? null);
  readonly closedSessions = computed(() => this.sessions().filter((s) => s.status === 'closed'));
  readonly liveVariance = computed(() => {
    const cur = this.openSession();
    if (!cur) return 0;
    return this.countedSignal() - cur.expected_cash;
  });

  readonly openForm = new FormGroup({
    opening_float: new FormControl(20000, {nonNullable: true, validators: [Validators.required, Validators.min(0)]}),
    note: new FormControl('', {nonNullable: true}),
  });

  readonly closeForm = new FormGroup({
    counted_cash: new FormControl(0, {nonNullable: true, validators: [Validators.required, Validators.min(0)]}),
    note: new FormControl('', {nonNullable: true}),
  });

  constructor() {
    this.closeForm.controls.counted_cash.valueChanges.subscribe((v) => {
      this.countedSignal.set(Math.round(Number(v) || 0));
    });
  }

  ngOnInit(): void {
    void this.loadSessions();
  }

  async loadSessions(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const res = await this.api.get<{items: CashSession[]}>('/cash-sessions');
      this.sessions.set(res.items);
      const open = res.items.find((s) => s.status === 'open');
      if (open) {
        this.closeForm.patchValue({counted_cash: open.expected_cash});
        this.countedSignal.set(open.expected_cash);
      }
    } catch (err) {
      this.errorMsg.set(
        err instanceof AppApiError ? err.message : 'Erreur lors du chargement de la caisse.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  async submitOpen(): Promise<void> {
    this.saving.set(true);
    try {
      await this.api.post('/cash-sessions/open', this.openForm.getRawValue());
      this.toast.success('Caisse ouverte');
      void this.loadSessions();
    } catch (err) {
      this.toast.error('Erreur', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.saving.set(false);
    }
  }

  async submitClose(): Promise<void> {
    const cur = this.openSession();
    if (!cur) return;
    this.saving.set(true);
    try {
      await this.api.post(`/cash-sessions/${cur.id}/close`, this.closeForm.getRawValue());
      this.toast.success('Caisse clôturée et verrouillée');
      void this.loadSessions();
    } catch (err) {
      this.toast.error('Clôture refusée', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.saving.set(false);
    }
  }

  fcfa(v: number): string {
    return formatFCFA(v);
  }

  formatDateTime(iso: string | null): string {
    return formatDateTimeCI(iso);
  }
}
