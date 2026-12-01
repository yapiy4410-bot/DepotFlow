import {ChangeDetectionStrategy, Component, inject, signal} from '@angular/core';
import {FormArray, FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {Router, RouterLink} from '@angular/router';
import {ProductCategory} from '../../core/domain/models';
import {AuthService} from '../../core/services/auth';
import {ToastService} from '../../core/services/toast';

@Component({
  selector: 'app-onboarding-page',
  imports: [ReactiveFormsModule, MatIconModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="min-h-screen bg-slate-50 dark:bg-slate-950 py-6 px-4 sm:px-6 lg:px-8 flex flex-col justify-center">
      <div class="max-w-3xl w-full mx-auto space-y-5">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2.5">
            <span class="w-8 h-8 rounded-xl bg-[#0B5FFF] text-white flex items-center justify-center font-display font-bold">
              D
            </span>
            <div>
              <h1 class="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
                Créer un dépôt DepotFlow
              </h1>
              <p class="text-xs text-slate-500 dark:text-slate-400">
                Configuration guidée en 3 étapes — moins de 5 minutes
              </p>
            </div>
          </div>

          <a
            [routerLink]="auth.isAuthenticated() ? '/dashboard' : '/login'"
            class="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 min-h-[40px] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">arrow_back</mat-icon>
            <span>{{ auth.isAuthenticated() ? 'Retour au tableau de bord' : 'Connexion' }}</span>
          </a>
        </div>

        <!-- Step Indicator -->
        <div class="grid grid-cols-3 gap-2">
          @for (s of steps; track s.num) {
            <div
              class="rounded-xl border px-3 py-2.5 text-xs font-semibold flex items-center gap-2 transition-colors"
              [class]="step() === s.num ? 'border-[#0B5FFF] bg-[#0B5FFF]/10 text-[#0B5FFF] dark:text-[#60A5FA]' : step() > s.num ? 'border-[#16A34A]/40 bg-[#16A34A]/10 text-[#15803D] dark:text-[#4ADE80]' : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-500'"
            >
              <span class="w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 bg-current/15">
                {{ s.num }}
              </span>
              <span class="truncate">{{ s.label }}</span>
            </div>
          }
        </div>

        @if (errorMsg()) {
          <div role="alert" class="rounded-xl border border-[#DC2626]/30 bg-[#DC2626]/10 px-4 py-3 text-sm text-[#B91C1C] dark:text-[#F87171]">
            {{ errorMsg() }}
          </div>
        }

        <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-7">
          @if (step() === 1) {
            <form [formGroup]="depotForm" class="space-y-4">
              <div>
                <h2 class="text-base font-bold text-slate-900 dark:text-slate-100">
                  1. Informations du dépôt et du propriétaire
                </h2>
                <p class="text-xs text-slate-500 dark:text-slate-400">
                  Ces informations figureront sur vos reçus PDF et vos rapports.
                </p>
              </div>

              <div>
                <label for="ob-depot-name" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Nom du dépôt *
                </label>
                <input
                  id="ob-depot-name"
                  type="text"
                  formControlName="depot_name"
                  placeholder="Ex. Dépôt Indénié Gaz & Eau"
                  class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 min-h-[44px] text-sm"
                />
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label for="ob-city" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Ville *
                  </label>
                  <input
                    id="ob-city"
                    type="text"
                    formControlName="city"
                    placeholder="Abengourou"
                    class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 min-h-[44px] text-sm"
                  />
                </div>
                <div>
                  <label for="ob-phone" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Téléphone du dépôt
                  </label>
                  <input
                    id="ob-phone"
                    type="tel"
                    formControlName="phone"
                    placeholder="+225 07 00 00 00 00"
                    class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 min-h-[44px] text-sm"
                  />
                </div>
              </div>

              <div>
                <label for="ob-address" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Quartier / Adresse
                </label>
                <input
                  id="ob-address"
                  type="text"
                  formControlName="address"
                  placeholder="Ex. Quartier Commerce, face gare routière"
                  class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 min-h-[44px] text-sm"
                />
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <label for="ob-owner-name" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Nom complet du propriétaire *
                  </label>
                  <input
                    id="ob-owner-name"
                    type="text"
                    formControlName="owner_name"
                    placeholder="Ex. Kouamé Yao"
                    class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 min-h-[44px] text-sm"
                  />
                </div>
                <div>
                  <label for="ob-owner-email" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    E-mail du propriétaire *
                  </label>
                  <input
                    id="ob-owner-email"
                    type="email"
                    formControlName="owner_email"
                    placeholder="patron@mondepot.ci"
                    class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 min-h-[44px] text-sm"
                  />
                </div>
              </div>

              <div class="flex justify-end pt-2">
                <button
                  type="button"
                  [disabled]="depotForm.invalid"
                  (click)="step.set(2)"
                  class="inline-flex items-center gap-2 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm disabled:opacity-50"
                >
                  <span>Continuer vers les produits</span>
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">arrow_forward</mat-icon>
                </button>
              </div>
            </form>
          }

          @if (step() === 2) {
            <div class="space-y-4">
              <div class="flex items-start justify-between gap-3">
                <div>
                  <h2 class="text-base font-bold text-slate-900 dark:text-slate-100">
                    2. Catalogue produits et prix FCFA
                  </h2>
                  <p class="text-xs text-slate-500 dark:text-slate-400">
                    Nous avons pré-chargé les formats courants en Côte d'Ivoire. Ajustez les tarifs ou ajoutez vos références.
                  </p>
                </div>
                <button
                  type="button"
                  (click)="addProduct()"
                  class="inline-flex items-center gap-1 rounded-xl border border-[#0B5FFF]/30 bg-[#0B5FFF]/8 text-[#0B5FFF] px-3 py-2 min-h-[40px] text-xs font-semibold shrink-0"
                >
                  <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">add</mat-icon>
                  <span>Ajouter</span>
                </button>
              </div>

              <div class="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                @for (ctrl of productsArray.controls; track $index) {
                  <div [formGroup]="ctrl" class="rounded-xl border border-slate-200 dark:border-slate-800 p-3 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div class="sm:col-span-4">
                      <label [for]="'ob-pname-' + $index" class="block text-[11px] font-medium text-slate-500 mb-1">Nom</label>
                      <input [id]="'ob-pname-' + $index" type="text" formControlName="name" class="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs" />
                    </div>
                    <div class="sm:col-span-2">
                      <label [for]="'ob-pcat-' + $index" class="block text-[11px] font-medium text-slate-500 mb-1">Type</label>
                      <select [id]="'ob-pcat-' + $index" formControlName="category" class="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-xs">
                        <option value="gas">Gaz</option>
                        <option value="water">Eau</option>
                        <option value="accessory">Accessoire</option>
                      </select>
                    </div>
                    <div class="sm:col-span-2">
                      <label [for]="'ob-psale-' + $index" class="block text-[11px] font-medium text-slate-500 mb-1">Vente FCFA</label>
                      <input [id]="'ob-psale-' + $index" type="number" min="0" formControlName="sale_price" class="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-mono" />
                    </div>
                    <div class="sm:col-span-2">
                      <label [for]="'ob-pcost-' + $index" class="block text-[11px] font-medium text-slate-500 mb-1">Achat FCFA</label>
                      <input [id]="'ob-pcost-' + $index" type="number" min="0" formControlName="cost_price" class="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-mono" />
                    </div>
                    <div class="sm:col-span-2 flex items-center gap-1.5">
                      <div class="flex-1">
                        <label [for]="'ob-pdep-' + $index" class="block text-[11px] font-medium text-slate-500 mb-1">Consigne</label>
                        <input [id]="'ob-pdep-' + $index" type="number" min="0" formControlName="deposit_amount" class="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-xs font-mono" />
                      </div>
                      @if (productsArray.length > 1) {
                        <button
                          type="button"
                          (click)="removeProduct($index)"
                          aria-label="Supprimer cette ligne"
                          class="mt-4 p-1.5 rounded-lg text-slate-400 hover:text-[#DC2626]"
                        >
                          <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">delete_outline</mat-icon>
                        </button>
                      }
                    </div>
                  </div>
                }
              </div>

              <div class="flex justify-between pt-2">
                <button
                  type="button"
                  (click)="step.set(1)"
                  class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm font-medium"
                >
                  Retour
                </button>
                <button
                  type="button"
                  (click)="step.set(3)"
                  class="inline-flex items-center gap-2 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm"
                >
                  <span>Saisir le stock initial</span>
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">arrow_forward</mat-icon>
                </button>
              </div>
            </div>
          }

          @if (step() === 3) {
            <div class="space-y-4">
              <div>
                <h2 class="text-base font-bold text-slate-900 dark:text-slate-100">
                  3. Stock initial pleines et vides
                </h2>
                <p class="text-xs text-slate-500 dark:text-slate-400">
                  Indiquez les quantités réellement présentes dans votre magasin aujourd'hui.
                </p>
              </div>

              <div class="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                @for (ctrl of productsArray.controls; track $index) {
                  <div [formGroup]="ctrl" class="rounded-xl border border-slate-200 dark:border-slate-800 p-3 grid grid-cols-12 gap-3 items-center">
                    <div class="col-span-6">
                      <div class="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {{ ctrl.value.name || 'Produit sans nom' }}
                      </div>
                      <div class="text-xs text-slate-500 font-mono">
                        {{ ctrl.value.sale_price }} FCFA
                      </div>
                    </div>
                    <div class="col-span-3">
                      <label [for]="'ob-full-' + $index" class="block text-[11px] font-medium text-slate-500 mb-1">
                        Pleines
                      </label>
                      <input
                        [id]="'ob-full-' + $index"
                        type="number"
                        min="0"
                        formControlName="qty_full"
                        class="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm font-mono"
                      />
                    </div>
                    <div class="col-span-3">
                      <label [for]="'ob-empty-' + $index" class="block text-[11px] font-medium text-slate-500 mb-1">
                        Vides
                      </label>
                      <input
                        [id]="'ob-empty-' + $index"
                        type="number"
                        min="0"
                        formControlName="qty_empty"
                        class="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm font-mono"
                      />
                    </div>
                  </div>
                }
              </div>

              <div class="flex justify-between pt-2">
                <button
                  type="button"
                  (click)="step.set(2)"
                  class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm font-medium"
                >
                  Retour
                </button>
                <button
                  type="button"
                  [disabled]="loading()"
                  (click)="submit()"
                  class="inline-flex items-center gap-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-semibold px-6 py-2.5 min-h-[44px] text-sm disabled:opacity-50"
                >
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">rocket_launch</mat-icon>
                  <span>{{ loading() ? 'Création en cours...' : 'Lancer mon dépôt' }}</span>
                </button>
              </div>
            </div>
          }
        </div>
      </div>
    </div>
  `,
})
export class OnboardingPage {
  readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  readonly step = signal<1 | 2 | 3>(1);
  readonly loading = signal(false);
  readonly errorMsg = signal('');

  readonly steps = [
    {num: 1 as const, label: 'Dépôt'},
    {num: 2 as const, label: 'Produits & Prix'},
    {num: 3 as const, label: 'Stock initial'},
  ];

  readonly depotForm = new FormGroup({
    depot_name: new FormControl('', {nonNullable: true, validators: [Validators.required, Validators.minLength(2)]}),
    city: new FormControl('Abengourou', {nonNullable: true, validators: [Validators.required]}),
    address: new FormControl('Quartier Commerce', {nonNullable: true}),
    phone: new FormControl('+225 07 00 00 00 00', {nonNullable: true}),
    owner_name: new FormControl(this.auth.user()?.full_name || '', {nonNullable: true, validators: [Validators.required]}),
    owner_email: new FormControl(this.auth.user()?.email || '', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
  });

  readonly productsArray = new FormArray([
    this.makeProductGroup('Gaz Petro Ivoire 6 kg', 'gas', 'Petro Ivoire', '6 kg', 2000, 1700, 12000, true, 25, 10),
    this.makeProductGroup('Gaz Petro Ivoire 12,5 kg', 'gas', 'Petro Ivoire', '12,5 kg', 5200, 4550, 18000, true, 15, 5),
    this.makeProductGroup('Bidon Eau Céleste 20 L', 'water', 'Céleste', '20 L', 1500, 1050, 3500, true, 30, 12),
    this.makeProductGroup('Pack Eau Minérale 1,5 L (x6)', 'water', 'Awa', '6x1,5 L', 2100, 1650, 0, false, 20, 0),
  ]);

  private makeProductGroup(
    name = '',
    category: ProductCategory = 'gas',
    brand = '',
    size = '',
    sale_price = 2000,
    cost_price = 1700,
    deposit_amount = 12000,
    is_returnable = true,
    qty_full = 10,
    qty_empty = 0,
  ) {
    return new FormGroup({
      name: new FormControl(name, {nonNullable: true}),
      category: new FormControl<ProductCategory>(category, {nonNullable: true}),
      brand: new FormControl(brand, {nonNullable: true}),
      size: new FormControl(size, {nonNullable: true}),
      sale_price: new FormControl(sale_price, {nonNullable: true}),
      cost_price: new FormControl(cost_price, {nonNullable: true}),
      deposit_amount: new FormControl(deposit_amount, {nonNullable: true}),
      is_returnable: new FormControl(is_returnable, {nonNullable: true}),
      qty_full: new FormControl(qty_full, {nonNullable: true}),
      qty_empty: new FormControl(qty_empty, {nonNullable: true}),
    });
  }

  addProduct(): void {
    this.productsArray.push(
      this.makeProductGroup('Nouveau produit', 'gas', '', '', 2000, 1600, 0, false, 10, 0),
    );
  }

  removeProduct(index: number): void {
    if (this.productsArray.length > 1) {
      this.productsArray.removeAt(index);
    }
  }

  async submit(): Promise<void> {
    if (this.depotForm.invalid) return;
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const info = this.depotForm.getRawValue();
      const items = this.productsArray.getRawValue().map((p) => ({
        ...p,
        is_returnable: p.deposit_amount > 0 ? true : p.is_returnable,
      }));
      await this.auth.completeOnboarding({
        ...info,
        products: items,
      });
      this.toast.success('Votre dépôt est prêt !');
      await this.router.navigateByUrl('/dashboard');
    } catch (err: unknown) {
      this.errorMsg.set(
        (err as {error?: {message?: string}})?.error?.message ||
          'Impossible de créer le dépôt.',
      );
    } finally {
      this.loading.set(false);
    }
  }
}
