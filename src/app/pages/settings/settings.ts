import {ChangeDetectionStrategy, Component, OnInit, inject, signal} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {formatFCFA} from '../../core/domain/format';
import {AuthSession, Depot, Membership, Product, Role} from '../../core/domain/models';
import {getRoleLabelFR} from '../../core/domain/permissions';
import {ApiService, AppApiError} from '../../core/services/api';
import {AuthService} from '../../core/services/auth';
import {PwaService} from '../../core/services/pwa';
import {ThemeService} from '../../core/services/theme';
import {ToastService} from '../../core/services/toast';
import {ConfirmDialog} from '../../shared/components/confirm-dialog';
import {ErrorState} from '../../shared/components/error-state';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatusBadge} from '../../shared/components/status-badge';

@Component({
  selector: 'app-settings-page',
  imports: [ReactiveFormsModule, MatIconModule, SkeletonLoader, ErrorState, StatusBadge, ConfirmDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-6">
      <div>
        <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Paramètres du dépôt
        </h1>
        <p class="text-sm text-slate-500 dark:text-slate-400">
          Informations générales, catalogue produits, équipe & rôles, thème et PWA
        </p>
      </div>

      @if (loading()) {
        <app-skeleton-loader mode="list" [count]="5" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadAll()" />
      } @else {
        <!-- Depot Settings -->
        <form [formGroup]="depotForm" (ngSubmit)="saveDepot()" class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <h2 class="text-base font-bold">Informations du dépôt</h2>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label for="set-depot-name" class="block text-xs font-medium mb-1">Nom du dépôt</label>
              <input id="set-depot-name" type="text" formControlName="name" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
            </div>
            <div>
              <label for="set-depot-city" class="block text-xs font-medium mb-1">Ville</label>
              <input id="set-depot-city" type="text" formControlName="city" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
            </div>
            <div>
              <label for="set-depot-address" class="block text-xs font-medium mb-1">Adresse</label>
              <input id="set-depot-address" type="text" formControlName="address" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
            </div>
            <div>
              <label for="set-depot-phone" class="block text-xs font-medium mb-1">Téléphone</label>
              <input id="set-depot-phone" type="text" formControlName="phone" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
            </div>
            <div>
              <label for="set-depot-lowstock" class="block text-xs font-medium mb-1">Seuil alerte stock par défaut</label>
              <input id="set-depot-lowstock" type="number" formControlName="low_stock_default" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm font-mono bg-transparent" />
            </div>
            <div>
              <label for="set-depot-variance" class="block text-xs font-medium mb-1">Seuil alerte écart de caisse (FCFA)</label>
              <input id="set-depot-variance" type="number" formControlName="cash_variance_threshold" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm font-mono bg-transparent" />
            </div>
          </div>
          <div class="flex justify-end">
            <button type="submit" [disabled]="saving()" class="rounded-xl bg-[#0B5FFF] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm">
              Enregistrer les paramètres
            </button>
          </div>
        </form>

        <!-- Products Catalog -->
        <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-base font-bold">Catalogue produits ({{ products().length }})</h2>
            <button
              type="button"
              (click)="productModalOpen.set(true)"
              class="rounded-xl bg-[#0B5FFF] text-white text-xs font-semibold px-3.5 py-2 min-h-[40px]"
            >
              + Ajouter un produit
            </button>
          </div>
          <div class="divide-y divide-slate-100 dark:divide-slate-800">
            @for (p of products(); track p.id) {
              <div class="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div class="text-sm font-semibold">{{ p.name }}</div>
                  <div class="text-xs text-slate-500">
                    Vente : <span class="font-mono">{{ fcfa(p.sale_price) }}</span> ·
                    Achat : <span class="font-mono">{{ fcfa(p.cost_price) }}</span> ·
                    Consigne : <span class="font-mono">{{ p.is_returnable ? fcfa(p.deposit_amount) : 'Non' }}</span>
                  </div>
                </div>
                <div class="flex items-center gap-2">
                  <button
                    type="button"
                    (click)="toggleFavorite(p)"
                    class="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs"
                  >
                    {{ p.is_favorite ? 'Favori ★' : 'Standard' }}
                  </button>
                  <button
                    type="button"
                    (click)="toggleProductActive(p)"
                    class="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs"
                  >
                    {{ p.is_active ? 'Actif' : 'Désactivé' }}
                  </button>
                </div>
              </div>
            }
          </div>
        </div>

        <!-- Team & Roles -->
        @if (auth.can('manage_roles')) {
          <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div class="flex items-center justify-between gap-2">
              <h2 class="text-base font-bold">Équipe & rôles</h2>
              <button
                type="button"
                (click)="inviteOpen.set(true)"
                class="rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold px-3.5 py-2 min-h-[40px]"
              >
                Inviter un membre
              </button>
            </div>
            <div class="divide-y divide-slate-100 dark:divide-slate-800">
              @for (m of members(); track m.id) {
                <div class="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div class="text-sm font-semibold">{{ m.full_name }}</div>
                    <div class="text-xs text-slate-500">{{ m.user_email }} · {{ roleLabel(m.role) }}</div>
                  </div>
                  <div class="flex items-center gap-2">
                    <app-status-badge [label]="m.is_active ? 'Actif' : 'Suspendu'" [tone]="m.is_active ? 'success' : 'danger'" />
                    <button
                      type="button"
                      (click)="toggleMemberActive(m)"
                      class="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium"
                    >
                      {{ m.is_active ? 'Désactiver' : 'Réactiver' }}
                    </button>
                  </div>
                </div>
              }
            </div>
          </div>
        }

        <!-- Preferences & PWA & Reset Demo -->
        <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <h2 class="text-base font-bold">Préférences & application</h2>
          <div class="flex flex-wrap gap-3">
            <button
              type="button"
              (click)="theme.toggle()"
              class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-xs font-semibold inline-flex items-center gap-2"
            >
              <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">{{ theme.isDark() ? 'light_mode' : 'dark_mode' }}</mat-icon>
              <span>{{ theme.isDark() ? 'Passer au mode clair' : 'Passer au mode sombre' }}</span>
            </button>

            @if (pwa.canShowInstallAction()) {
              <button
                type="button"
                (click)="pwa.promptInstall()"
                class="rounded-xl border border-[#0B5FFF]/40 text-[#0B5FFF] px-4 py-2.5 min-h-[44px] text-xs font-semibold inline-flex items-center gap-2"
              >
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">install_mobile</mat-icon>
                <span>Installer DepotFlow (PWA uniquement)</span>
              </button>
            } @else {
              <span class="rounded-xl border border-[#16A34A]/30 bg-[#16A34A]/10 text-[#15803D] dark:text-[#4ADE80] px-4 py-2.5 min-h-[44px] text-xs font-semibold inline-flex items-center gap-2">
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">verified</mat-icon>
                <span>Application installée en mode PWA</span>
              </span>
            }

            @if (auth.can('reset_demo')) {
              <button
                type="button"
                (click)="resetConfirmOpen.set(true)"
                class="rounded-xl border border-[#DC2626]/40 text-[#DC2626] px-4 py-2.5 min-h-[44px] text-xs font-semibold inline-flex items-center gap-2"
              >
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">restart_alt</mat-icon>
                <span>Réinitialiser les données de démonstration</span>
              </button>
            }
          </div>
        </div>
      }

      <!-- New Product Modal -->
      @if (productModalOpen()) {
        <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Fermer la fenêtre produit"
            (click)="productModalOpen.set(false)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <form
            [formGroup]="productForm"
            (ngSubmit)="submitProduct()"
            class="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3"
          >
            <h3 class="text-base font-bold">Nouveau produit</h3>
            <input type="text" formControlName="name" placeholder="Nom (ex. Gaz Total 12,5 kg) *" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
            <div class="grid grid-cols-2 gap-2.5">
              <select formControlName="category" class="rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2.5 min-h-[44px] text-sm bg-white dark:bg-slate-950">
                <option value="gas">Gaz</option>
                <option value="water">Eau</option>
                <option value="accessory">Accessoire</option>
              </select>
              <input type="text" formControlName="size" placeholder="Format (6 kg, 20 L...)" class="rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
            </div>
            <div class="grid grid-cols-3 gap-2">
              <div>
                <label for="prod-sale-price" class="block text-[10px] text-slate-500">Prix vente</label>
                <input id="prod-sale-price" type="number" formControlName="sale_price" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-2.5 py-2 text-sm font-mono bg-transparent" />
              </div>
              <div>
                <label for="prod-cost-price" class="block text-[10px] text-slate-500">Coût achat</label>
                <input id="prod-cost-price" type="number" formControlName="cost_price" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-2.5 py-2 text-sm font-mono bg-transparent" />
              </div>
              <div>
                <label for="prod-deposit" class="block text-[10px] text-slate-500">Consigne</label>
                <input id="prod-deposit" type="number" formControlName="deposit_amount" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-2.5 py-2 text-sm font-mono bg-transparent" />
              </div>
            </div>
            <div class="grid grid-cols-2 gap-2">
              <div>
                <label for="prod-qty-full" class="block text-[10px] text-slate-500">Stock plein initial</label>
                <input id="prod-qty-full" type="number" formControlName="qty_full" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-2.5 py-2 text-sm font-mono bg-transparent" />
              </div>
              <div>
                <label for="prod-low-threshold" class="block text-[10px] text-slate-500">Seuil alerte</label>
                <input id="prod-low-threshold" type="number" formControlName="low_stock_threshold" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-2.5 py-2 text-sm font-mono bg-transparent" />
              </div>
            </div>
            <label class="flex items-center gap-2 text-xs">
              <input type="checkbox" formControlName="is_returnable" class="w-4 h-4 accent-[#0B5FFF]" />
              <span>Bouteille / bidon consigné (retournable)</span>
            </label>
            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="productModalOpen.set(false)" class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm">Annuler</button>
              <button type="submit" [disabled]="saving() || productForm.invalid" class="rounded-xl bg-[#0B5FFF] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm">Créer</button>
            </div>
          </form>
        </div>
      }

      <!-- Invite Member Modal -->
      @if (inviteOpen()) {
        <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Fermer l'invitation"
            (click)="inviteOpen.set(false)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <form
            [formGroup]="inviteForm"
            (ngSubmit)="submitInvite()"
            class="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3.5"
          >
            <h3 class="text-base font-bold">Inviter un membre dans l'équipe</h3>
            <input type="text" formControlName="full_name" placeholder="Nom complet *" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
            <input type="email" formControlName="user_email" placeholder="Adresse e-mail *" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
            <select formControlName="role" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-white dark:bg-slate-950">
              <option value="manager">Gérant</option>
              <option value="cashier">Caissier / Vendeur</option>
              <option value="driver">Livreur</option>
            </select>
            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="inviteOpen.set(false)" class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm">Annuler</button>
              <button type="submit" [disabled]="saving() || inviteForm.invalid" class="rounded-xl bg-[#0B5FFF] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm">Inviter</button>
            </div>
          </form>
        </div>
      }

      <app-confirm-dialog
        [open]="resetConfirmOpen()"
        title="Réinitialiser les données de démonstration"
        message="Toutes les ventes, clients, stocks et mouvements seront restaurés à l'état initial du « Dépôt Abengourou Centre »."
        confirmLabel="Réinitialiser"
        [busy]="saving()"
        (cancelled)="resetConfirmOpen.set(false)"
        (confirmed)="confirmResetDemo()"
      />
    </div>
  `,
})
export class SettingsPage implements OnInit {
  private readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  readonly theme = inject(ThemeService);
  readonly pwa = inject(PwaService);
  private readonly toast = inject(ToastService);

  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly saving = signal(false);
  readonly products = signal<Product[]>([]);
  readonly members = signal<Membership[]>([]);
  readonly productModalOpen = signal(false);
  readonly inviteOpen = signal(false);
  readonly resetConfirmOpen = signal(false);

  readonly depotForm = new FormGroup({
    name: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    city: new FormControl('', {nonNullable: true}),
    address: new FormControl('', {nonNullable: true}),
    phone: new FormControl('', {nonNullable: true}),
    low_stock_default: new FormControl(5, {nonNullable: true}),
    cash_variance_threshold: new FormControl(2000, {nonNullable: true}),
  });

  readonly productForm = new FormGroup({
    name: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    category: new FormControl<'gas' | 'water' | 'accessory'>('gas', {nonNullable: true}),
    size: new FormControl('6 kg', {nonNullable: true}),
    sale_price: new FormControl(2000, {nonNullable: true}),
    cost_price: new FormControl(1700, {nonNullable: true}),
    deposit_amount: new FormControl(12000, {nonNullable: true}),
    qty_full: new FormControl(10, {nonNullable: true}),
    low_stock_threshold: new FormControl(5, {nonNullable: true}),
    is_returnable: new FormControl(true, {nonNullable: true}),
  });

  readonly inviteForm = new FormGroup({
    full_name: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    user_email: new FormControl('', {nonNullable: true, validators: [Validators.required, Validators.email]}),
    role: new FormControl<Role>('cashier', {nonNullable: true}),
  });

  ngOnInit(): void {
    const d = this.auth.depot();
    if (d) {
      this.depotForm.patchValue({
        name: d.name,
        city: d.city,
        address: d.address,
        phone: d.phone,
        low_stock_default: d.low_stock_default,
        cash_variance_threshold: d.cash_variance_threshold,
      });
    }
    void this.loadAll();
  }

  async loadAll(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const prodRes = await this.api.get<{items: Product[]}>('/products?include_inactive=true');
      this.products.set(prodRes.items);
      if (this.auth.can('manage_roles')) {
        const memRes = await this.api.get<{items: Membership[]}>('/members');
        this.members.set(memRes.items);
      }
    } catch (err) {
      this.errorMsg.set(
        err instanceof AppApiError ? err.message : 'Erreur lors du chargement des paramètres.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  async saveDepot(): Promise<void> {
    if (this.depotForm.invalid) return;
    this.saving.set(true);
    try {
      const updated = await this.api.patch<Depot>('/depot', this.depotForm.getRawValue());
      this.auth.updateDepotLocal(updated);
      this.toast.success('Paramètres enregistrés');
    } catch (err) {
      this.toast.error('Erreur', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.saving.set(false);
    }
  }

  async submitProduct(): Promise<void> {
    if (this.productForm.invalid) return;
    this.saving.set(true);
    try {
      await this.api.post('/products', {...this.productForm.getRawValue(), is_favorite: true});
      this.toast.success('Produit ajouté');
      this.productModalOpen.set(false);
      void this.loadAll();
    } catch (err) {
      this.toast.error('Erreur', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.saving.set(false);
    }
  }

  async toggleFavorite(p: Product): Promise<void> {
    await this.api.patch(`/products/${p.id}`, {is_favorite: !p.is_favorite});
    void this.loadAll();
  }

  async toggleProductActive(p: Product): Promise<void> {
    await this.api.patch(`/products/${p.id}`, {is_active: !p.is_active});
    void this.loadAll();
  }

  async submitInvite(): Promise<void> {
    if (this.inviteForm.invalid) return;
    this.saving.set(true);
    try {
      await this.api.post('/members/invite', this.inviteForm.getRawValue());
      this.toast.success('Membre invité avec succès');
      this.inviteOpen.set(false);
      this.inviteForm.reset({full_name: '', user_email: '', role: 'cashier'});
      void this.loadAll();
    } catch (err) {
      this.toast.error('Erreur', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.saving.set(false);
    }
  }

  async toggleMemberActive(m: Membership): Promise<void> {
    try {
      await this.api.patch(`/members/${m.id}`, {is_active: !m.is_active});
      this.toast.success('Statut membre mis à jour');
      void this.loadAll();
    } catch (err) {
      this.toast.error('Erreur', err instanceof Error ? err.message : 'Erreur');
    }
  }

  async confirmResetDemo(): Promise<void> {
    this.saving.set(true);
    try {
      const res = await this.api.post<{message: string; session: AuthSession}>('/demo/reset', {});
      this.auth.setSession(res.session);
      this.resetConfirmOpen.set(false);
      this.toast.success('Démonstration réinitialisée');
      void this.loadAll();
    } catch (err) {
      this.toast.error('Erreur', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.saving.set(false);
    }
  }

  roleLabel(r: Role): string {
    return getRoleLabelFR(r);
  }

  fcfa(v: number): string {
    return formatFCFA(v);
  }
}
