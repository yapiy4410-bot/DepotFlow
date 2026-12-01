import {ChangeDetectionStrategy, Component, OnInit, computed, inject, signal} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {formatFCFA} from '../../core/domain/format';
import {Driver} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';
import {AuthService} from '../../core/services/auth';
import {ToastService} from '../../core/services/toast';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {MoneyText} from '../../shared/components/money-text';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatCard} from '../../shared/components/stat-card';
import {StatusBadge} from '../../shared/components/status-badge';

interface DriverWithStats extends Driver {
  stats: {
    total_assigned: number;
    delivered_count: number;
    total_commission: number;
    cash_collected: number;
  };
}

@Component({
  selector: 'app-drivers-page',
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
            Livreurs & commissions
          </h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            Performance, encaissements et calcul des commissions
          </p>
        </div>
        @if (auth.can('manage_drivers')) {
          <button
            type="button"
            (click)="openCreateModal()"
            class="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white text-sm font-semibold px-4 py-2.5 min-h-[44px]"
          >
            <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">add</mat-icon>
            <span>Ajouter un livreur</span>
          </button>
        }
      </div>

      @if (!loading() && !errorMsg() && drivers().length > 0) {
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <app-stat-card
            label="Livreurs actifs"
            [value]="String(totals().activeCount)"
            [subtext]="'Sur ' + drivers().length + ' enregistré(s)'"
            icon="two_wheeler"
          />
          <app-stat-card
            label="Livraisons effectuées"
            [value]="String(totals().delivered)"
            [subtext]="'Sur ' + totals().assigned + ' assignée(s)'"
            icon="local_shipping"
            valueClass="text-[#0B5FFF] dark:text-[#60A5FA]"
          />
          <app-stat-card
            label="Espèces encaissées"
            [value]="fcfa(totals().cash)"
            subtext="Collecte à la livraison"
            icon="payments"
          />
          <app-stat-card
            label="Commissions totales"
            [value]="fcfa(totals().commissions)"
            subtext="Fixes & pourcentages"
            icon="workspace_premium"
            valueClass="text-[#16A34A] dark:text-[#4ADE80]"
          />
        </div>
      }

      @if (loading()) {
        <app-skeleton-loader mode="list" [count]="3" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadDrivers()" />
      } @else if (drivers().length === 0) {
        <app-empty-state
          icon="two_wheeler"
          title="Aucun livreur enregistré"
          description="Ajoutez vos livreurs pour leur assigner des courses et suivre leurs commissions."
          actionLabel="Ajouter un livreur"
          (action)="openCreateModal()"
        />
      } @else {
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          @for (dr of drivers(); track dr.id) {
            <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div class="flex items-start justify-between gap-2">
                <div>
                  <h3 class="text-base font-bold text-slate-900 dark:text-white">{{ dr.name }}</h3>
                  <div class="text-xs text-slate-500 mt-0.5">{{ dr.vehicle }} · {{ dr.phone }}</div>
                  @if (dr.user_email) {
                    <div class="text-[11px] text-slate-400 mt-0.5">{{ dr.user_email }}</div>
                  }
                </div>
                <app-status-badge [label]="dr.is_active ? 'Actif' : 'Inactif'" [tone]="dr.is_active ? 'success' : 'neutral'" />
              </div>

              <div class="grid grid-cols-3 gap-2 text-center">
                <div class="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
                  <div class="text-[11px] text-slate-500">Livrées</div>
                  <div class="text-base font-mono font-bold">{{ dr.stats.delivered_count }} / {{ dr.stats.total_assigned }}</div>
                </div>
                <div class="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
                  <div class="text-[11px] text-slate-500">Encaissé</div>
                  <div class="mt-0.5"><app-money-text [amount]="dr.stats.cash_collected" size="sm" [bold]="true" /></div>
                </div>
                <div class="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
                  <div class="text-[11px] text-slate-500">Commissions</div>
                  <div class="mt-0.5"><app-money-text [amount]="dr.stats.total_commission" size="sm" tone="primary" [bold]="true" /></div>
                </div>
              </div>

              <div class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800 pt-3">
                <div class="text-xs text-slate-500">
                  Règle : {{ dr.commission_type === 'fixed' ? fcfa(dr.commission_value) + ' par livraison' : dr.commission_value + ' % du montant' }}
                </div>
                @if (auth.can('manage_drivers')) {
                  <div class="flex items-center gap-1.5">
                    <button
                      type="button"
                      (click)="openEditModal(dr)"
                      class="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                    >
                      <mat-icon class="!text-[15px] !w-[15px] !h-[15px]">edit</mat-icon>
                      <span>Modifier</span>
                    </button>
                    <button
                      type="button"
                      (click)="toggleActive(dr)"
                      class="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      {{ dr.is_active ? 'Désactiver' : 'Réactiver' }}
                    </button>
                  </div>
                }
              </div>
            </div>
          }
        </div>
      }

      @if (modalOpen()) {
        <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Fermer la fenêtre"
            (click)="closeModal()"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <form
            [formGroup]="driverForm"
            (ngSubmit)="submitForm()"
            class="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3.5"
          >
            <h3 class="text-base font-bold">{{ editingId() ? 'Modifier le livreur' : 'Nouveau livreur' }}</h3>

            <div>
              <label for="drv-name" class="block text-xs font-medium mb-1">Nom complet *</label>
              <input id="drv-name" type="text" formControlName="name" placeholder="Ex. Koné Moussa" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
            </div>

            <div>
              <label for="drv-phone" class="block text-xs font-medium mb-1">Téléphone (10 chiffres) *</label>
              <input id="drv-phone" type="tel" formControlName="phone" placeholder="07 00 00 00 00" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
            </div>

            <div>
              <label for="drv-vehicle" class="block text-xs font-medium mb-1">Véhicule</label>
              <input id="drv-vehicle" type="text" formControlName="vehicle" placeholder="Ex. Tricycle Apsonic" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
            </div>

            <div>
              <label for="drv-email" class="block text-xs font-medium mb-1">E-mail de connexion (rôle livreur)</label>
              <input id="drv-email" type="email" formControlName="user_email" placeholder="livreur@depotflow.ci" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
            </div>

            <div class="grid grid-cols-2 gap-3">
              <div>
                <label for="drv-comm-type" class="block text-xs font-medium mb-1">Type de commission</label>
                <select id="drv-comm-type" formControlName="commission_type" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2.5 min-h-[44px] text-sm bg-white dark:bg-slate-950">
                  <option value="fixed">Fixe (FCFA)</option>
                  <option value="percent">Pourcentage (%)</option>
                </select>
              </div>
              <div>
                <label for="drv-comm-val" class="block text-xs font-medium mb-1">Valeur</label>
                <input id="drv-comm-val" type="number" min="0" formControlName="commission_value" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2.5 min-h-[44px] text-sm font-mono bg-transparent" />
              </div>
            </div>

            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="closeModal()" class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm">Annuler</button>
              <button type="submit" [disabled]="saving() || driverForm.invalid" class="rounded-xl bg-[#0B5FFF] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm disabled:opacity-50">
                {{ saving() ? 'Enregistrement...' : 'Enregistrer' }}
              </button>
            </div>
          </form>
        </div>
      }
    </div>
  `,
})
export class DriversPage implements OnInit {
  private readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);

  readonly String = String;
  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly saving = signal(false);
  readonly drivers = signal<DriverWithStats[]>([]);
  readonly modalOpen = signal(false);
  readonly editingId = signal<string | null>(null);

  readonly totals = computed(() =>
    this.drivers().reduce(
      (acc, d) => ({
        activeCount: acc.activeCount + (d.is_active ? 1 : 0),
        delivered: acc.delivered + d.stats.delivered_count,
        assigned: acc.assigned + d.stats.total_assigned,
        cash: acc.cash + d.stats.cash_collected,
        commissions: acc.commissions + d.stats.total_commission,
      }),
      {activeCount: 0, delivered: 0, assigned: 0, cash: 0, commissions: 0},
    ),
  );

  readonly driverForm = new FormGroup({
    name: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    phone: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    vehicle: new FormControl('Tricycle', {nonNullable: true}),
    user_email: new FormControl('', {nonNullable: true}),
    commission_type: new FormControl<'fixed' | 'percent'>('fixed', {nonNullable: true}),
    commission_value: new FormControl(500, {nonNullable: true}),
  });

  ngOnInit(): void {
    void this.loadDrivers();
  }

  async loadDrivers(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const res = await this.api.get<{items: DriverWithStats[]}>('/drivers');
      this.drivers.set(res.items);
    } catch (err) {
      this.errorMsg.set(
        err instanceof AppApiError ? err.message : 'Erreur lors du chargement des livreurs.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  openCreateModal(): void {
    this.editingId.set(null);
    this.driverForm.reset({
      name: '',
      phone: '',
      vehicle: 'Tricycle',
      user_email: '',
      commission_type: 'fixed',
      commission_value: 500,
    });
    this.modalOpen.set(true);
  }

  openEditModal(dr: DriverWithStats): void {
    this.editingId.set(dr.id);
    this.driverForm.setValue({
      name: dr.name,
      phone: dr.phone,
      vehicle: dr.vehicle,
      user_email: dr.user_email,
      commission_type: dr.commission_type,
      commission_value: dr.commission_value,
    });
    this.modalOpen.set(true);
  }

  closeModal(): void {
    this.modalOpen.set(false);
    this.editingId.set(null);
  }

  async submitForm(): Promise<void> {
    if (this.driverForm.invalid || this.saving()) return;
    this.saving.set(true);
    try {
      const id = this.editingId();
      if (id) {
        await this.api.patch(`/drivers/${id}`, this.driverForm.getRawValue());
        this.toast.success('Livreur mis à jour');
      } else {
        await this.api.post('/drivers', this.driverForm.getRawValue());
        this.toast.success('Livreur ajouté');
      }
      this.closeModal();
      void this.loadDrivers();
    } catch (err) {
      this.toast.error('Erreur', err instanceof Error ? err.message : 'Vérifiez les champs.');
    } finally {
      this.saving.set(false);
    }
  }

  async toggleActive(dr: DriverWithStats): Promise<void> {
    try {
      await this.api.patch(`/drivers/${dr.id}`, {is_active: !dr.is_active});
      this.toast.info(dr.is_active ? 'Livreur désactivé' : 'Livreur réactivé');
      void this.loadDrivers();
    } catch (err) {
      this.toast.error('Erreur', err instanceof Error ? err.message : 'Impossible de modifier le statut.');
    }
  }

  fcfa(v: number): string {
    return formatFCFA(v);
  }
}
