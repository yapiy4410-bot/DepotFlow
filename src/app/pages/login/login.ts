import {ChangeDetectionStrategy, Component, inject, signal} from '@angular/core';
import {FormArray, FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {Router} from '@angular/router';
import {Role} from '../../core/domain/models';
import {AuthService} from '../../core/services/auth';
import {PwaService} from '../../core/services/pwa';
import {ToastService} from '../../core/services/toast';

@Component({
  selector: 'app-login-page',
  imports: [ReactiveFormsModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col justify-center py-8 px-4 sm:px-6 lg:px-8">
      <div class="max-w-4xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <!-- Brand & Value Summary -->
        <div class="lg:col-span-5 rounded-2xl bg-[#0B5FFF] text-white p-6 sm:p-8 flex flex-col justify-between gap-6">
          <div class="space-y-4">
            <div class="flex items-center gap-2.5">
              <div class="w-9 h-9 rounded-xl bg-white text-[#0B5FFF] flex items-center justify-center font-display font-bold text-lg">
                D
              </div>
              <span class="font-display font-bold text-xl tracking-tight">DepotFlow</span>
            </div>
            <h1 class="text-2xl sm:text-3xl font-bold leading-tight">
              Stock, dettes clients et bénéfice réel depuis votre téléphone.
            </h1>
            <p class="text-sm text-white/85 leading-relaxed">
              Conçu pour les dépôts de gaz butane et d'eau en Côte d'Ivoire : ventes au comptoir en moins de 20 secondes, consignes, crédits et clôture de caisse en FCFA.
            </p>
          </div>

          <div class="space-y-3 border-t border-white/20 pt-4">
            <div class="space-y-2 text-xs text-white/90">
              <div class="flex items-center gap-2">
                <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">check_circle</mat-icon>
                <span>Montants entiers en FCFA · Fuseau Africa/Abidjan</span>
              </div>
              <div class="flex items-center gap-2">
                <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">check_circle</mat-icon>
                <span>Téléchargeable uniquement en PWA (Android, iPhone, PC)</span>
              </div>
              <div class="flex items-center gap-2">
                <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">check_circle</mat-icon>
                <span>Dépôt pré-chargé : Dépôt Abengourou Centre</span>
              </div>
            </div>

            @if (pwa.canShowInstallAction()) {
              <button
                type="button"
                (click)="pwa.promptInstall()"
                class="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-white text-[#0B5FFF] hover:bg-white/95 font-semibold px-4 py-2.5 min-h-[44px] text-xs sm:text-sm transition-colors"
              >
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">install_mobile</mat-icon>
                <span>Installer l'application (PWA uniquement)</span>
              </button>
            } @else {
              <div class="inline-flex items-center gap-2 rounded-xl bg-white/15 px-3 py-2 text-xs font-semibold text-white">
                <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">verified</mat-icon>
                <span>Application lancée en mode PWA installée</span>
              </div>
            }
          </div>
        </div>

        <!-- Auth / Onboarding Panel -->
        <div class="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <!-- Mode Tabs -->
            <div class="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 mb-6">
              <button
                type="button"
                (click)="mode.set('login')"
                class="flex-1 py-2 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors min-h-[40px]"
                [class]="mode() === 'login' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'"
              >
                Connexion
              </button>
              <button
                type="button"
                (click)="mode.set('onboarding')"
                class="flex-1 py-2 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors min-h-[40px]"
                [class]="mode() === 'onboarding' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'"
              >
                Créer un nouveau dépôt
              </button>
            </div>

            @if (errorMsg()) {
              <div role="alert" class="mb-4 rounded-xl border border-[#DC2626]/30 bg-[#DC2626]/10 px-4 py-3 text-sm text-[#B91C1C] dark:text-[#F87171]">
                {{ errorMsg() }}
              </div>
            }

            @if (mode() === 'login') {
              <div class="space-y-6">
                <form [formGroup]="loginForm" (ngSubmit)="submitEmailLogin()" class="space-y-4">
                  <div>
                    <label for="loginEmail" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Adresse e-mail professionnelle
                    </label>
                    <input
                      id="loginEmail"
                      type="email"
                      formControlName="email"
                      placeholder="Ex. owner@depotflow.ci"
                      class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 min-h-[44px] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0B5FFF]"
                    />
                  </div>
                  <button
                    type="submit"
                    [disabled]="loading() || loginForm.invalid"
                    class="w-full rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white font-semibold py-2.5 px-4 min-h-[46px] text-sm transition-colors disabled:opacity-50"
                  >
                    {{ loading() ? 'Connexion...' : 'Se connecter avec mon e-mail' }}
                  </button>
                </form>

                <div class="border-t border-slate-200 dark:border-slate-800 pt-5 space-y-3">
                  <div class="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Accès direct démonstration — Dépôt Abengourou Centre
                  </div>
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    @for (demo of demoRoles; track demo.role) {
                      <button
                        type="button"
                        [disabled]="loading()"
                        (click)="quickDemoLogin(demo.role)"
                        class="flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#0B5FFF]/50 hover:bg-slate-50 dark:hover:bg-slate-800/70 p-3 text-left transition-colors min-h-[56px]"
                      >
                        <div class="w-9 h-9 rounded-lg flex items-center justify-center shrink-0" [class]="demo.badgeClass">
                          <mat-icon class="!text-[19px] !w-[19px] !h-[19px]">{{ demo.icon }}</mat-icon>
                        </div>
                        <div class="min-w-0">
                          <div class="text-sm font-semibold text-slate-900 dark:text-slate-100">{{ demo.label }}</div>
                          <div class="text-xs text-slate-500 dark:text-slate-400 truncate">{{ demo.desc }}</div>
                        </div>
                      </button>
                    }
                  </div>
                </div>
              </div>
            } @else {
              <!-- 3-Step Onboarding Wizard -->
              <div class="space-y-5">
                <div class="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <span [class.text-[#0B5FFF]]="step() === 1">1. Dépôt</span>
                  <span>·</span>
                  <span [class.text-[#0B5FFF]]="step() === 2">2. Produits</span>
                  <span>·</span>
                  <span [class.text-[#0B5FFF]]="step() === 3">3. Stock initial</span>
                </div>

                @if (step() === 1) {
                  <div [formGroup]="depotStepForm" class="space-y-3">
                    <div>
                      <label for="onboard-depot-name" class="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Nom du dépôt *</label>
                      <input id="onboard-depot-name" type="text" formControlName="depot_name" placeholder="Ex. Dépôt Indénié Gaz & Eau" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 min-h-[44px] text-sm" />
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label for="onboard-city" class="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Ville *</label>
                        <input id="onboard-city" type="text" formControlName="city" placeholder="Abengourou" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 min-h-[44px] text-sm" />
                      </div>
                      <div>
                        <label for="onboard-phone" class="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Téléphone</label>
                        <input id="onboard-phone" type="tel" formControlName="phone" placeholder="+225 07 00 00 00 00" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 min-h-[44px] text-sm" />
                      </div>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label for="onboard-owner-name" class="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Votre nom complet *</label>
                        <input id="onboard-owner-name" type="text" formControlName="owner_name" placeholder="Kouamé Yao" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 min-h-[44px] text-sm" />
                      </div>
                      <div>
                        <label for="onboard-owner-email" class="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Votre e-mail *</label>
                        <input id="onboard-owner-email" type="email" formControlName="owner_email" placeholder="patron@mondepot.ci" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 min-h-[44px] text-sm" />
                      </div>
                    </div>
                    <div class="flex justify-end pt-2">
                      <button
                        type="button"
                        [disabled]="depotStepForm.invalid"
                        (click)="step.set(2)"
                        class="rounded-xl bg-[#0B5FFF] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm disabled:opacity-50"
                      >
                        Continuer vers les produits
                      </button>
                    </div>
                  </div>
                }

                @if (step() === 2) {
                  <div class="space-y-3">
                    <p class="text-xs text-slate-500 dark:text-slate-400">
                      Vérifiez ou ajoutez les produits principaux de votre dépôt.
                    </p>
                    <div class="space-y-2 max-h-60 overflow-y-auto pr-1">
                      @for (ctrl of onboardingProducts.controls; track $index) {
                        <div [formGroup]="ctrl" class="grid grid-cols-12 gap-2 items-center border border-slate-200 dark:border-slate-800 rounded-xl p-2.5">
                          <input type="text" formControlName="name" placeholder="Nom" class="col-span-5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs bg-transparent" />
                          <select formControlName="category" class="col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1.5 text-xs bg-white dark:bg-slate-900">
                            <option value="gas">Gaz</option>
                            <option value="water">Eau</option>
                            <option value="accessory">Accessoire</option>
                          </select>
                          <input type="number" formControlName="sale_price" placeholder="Prix FCFA" class="col-span-4 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-mono bg-transparent" />
                        </div>
                      }
                    </div>
                    <button
                      type="button"
                      (click)="addOnboardingProduct()"
                      class="text-xs font-semibold text-[#0B5FFF] hover:underline inline-flex items-center gap-1"
                    >
                      <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">add</mat-icon>
                      <span>Ajouter un produit</span>
                    </button>
                    <div class="flex justify-between pt-2">
                      <button type="button" (click)="step.set(1)" class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm">Retour</button>
                      <button type="button" (click)="step.set(3)" class="rounded-xl bg-[#0B5FFF] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm">Saisir le stock initial</button>
                    </div>
                  </div>
                }

                @if (step() === 3) {
                  <div class="space-y-3">
                    <p class="text-xs text-slate-500 dark:text-slate-400">
                      Indiquez les quantités pleines et vides disponibles aujourd'hui.
                    </p>
                    <div class="space-y-2 max-h-60 overflow-y-auto pr-1">
                      @for (ctrl of onboardingProducts.controls; track $index) {
                        <div [formGroup]="ctrl" class="grid grid-cols-12 gap-2 items-center border border-slate-200 dark:border-slate-800 rounded-xl p-2.5">
                          <div class="col-span-6 text-xs font-medium truncate">{{ ctrl.value.name }}</div>
                          <div class="col-span-3">
                            <label [for]="'onboard-full-' + $index" class="block text-[10px] text-slate-400">Pleines</label>
                            <input [id]="'onboard-full-' + $index" type="number" formControlName="qty_full" class="w-full rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-xs font-mono bg-transparent" />
                          </div>
                          <div class="col-span-3">
                            <label [for]="'onboard-empty-' + $index" class="block text-[10px] text-slate-400">Vides</label>
                            <input [id]="'onboard-empty-' + $index" type="number" formControlName="qty_empty" class="w-full rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-xs font-mono bg-transparent" />
                          </div>
                        </div>
                      }
                    </div>
                    <div class="flex justify-between pt-2">
                      <button type="button" (click)="step.set(2)" class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm">Retour</button>
                      <button
                        type="button"
                        [disabled]="loading()"
                        (click)="submitOnboarding()"
                        class="rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm disabled:opacity-50"
                      >
                        {{ loading() ? 'Création...' : 'Lancer mon dépôt' }}
                      </button>
                    </div>
                  </div>
                }
              </div>
            }
          </div>
        </div>
      </div>
    </div>
  `,
})
export class LoginPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  readonly pwa = inject(PwaService);

  readonly mode = signal<'login' | 'onboarding'>('login');
  readonly step = signal<1 | 2 | 3>(1);
  readonly loading = signal(false);
  readonly errorMsg = signal('');

  readonly loginForm = new FormGroup({
    email: new FormControl('owner@depotflow.ci', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
  });

  readonly depotStepForm = new FormGroup({
    depot_name: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    city: new FormControl('Abengourou', {nonNullable: true, validators: [Validators.required]}),
    address: new FormControl('Quartier Commerce', {nonNullable: true}),
    phone: new FormControl('+225 07 00 00 00 00', {nonNullable: true}),
    owner_name: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    owner_email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
  });

  readonly onboardingProducts = new FormArray([
    this.makeProductGroup('Gaz Petro Ivoire 6 kg', 'gas', 2000, 1700, 12000, true, 20, 10),
    this.makeProductGroup('Gaz Petro Ivoire 12,5 kg', 'gas', 5200, 4550, 18000, true, 15, 5),
    this.makeProductGroup('Bidon Eau Céleste 20 L', 'water', 1500, 1050, 3500, true, 25, 12),
  ]);

  readonly demoRoles: {
    role: Role;
    label: string;
    desc: string;
    icon: string;
    badgeClass: string;
  }[] = [
    {
      role: 'owner',
      label: 'Propriétaire',
      desc: 'Vue complète, bénéfices, IA, journal',
      icon: 'verified_user',
      badgeClass: 'bg-[#0B5FFF]/12 text-[#0B5FFF]',
    },
    {
      role: 'manager',
      label: 'Gérant',
      desc: 'Stock, livraisons, caisse, rapports',
      icon: 'manage_accounts',
      badgeClass: 'bg-[#FF7A1A]/15 text-[#D95B00]',
    },
    {
      role: 'cashier',
      label: 'Caissier / Vendeur',
      desc: 'Ventes rapides, encaissements',
      icon: 'point_of_sale',
      badgeClass: 'bg-[#16A34A]/12 text-[#16A34A]',
    },
    {
      role: 'driver',
      label: 'Livreur',
      desc: 'Mes livraisons du jour & validation',
      icon: 'two_wheeler',
      badgeClass: 'bg-[#06B6D4]/15 text-[#0891B2]',
    },
  ];

  private makeProductGroup(
    name = '',
    category: 'gas' | 'water' | 'accessory' = 'gas',
    sale_price = 2000,
    cost_price = 1700,
    deposit_amount = 12000,
    is_returnable = true,
    qty_full = 10,
    qty_empty = 0,
  ) {
    return new FormGroup({
      name: new FormControl(name, {nonNullable: true}),
      category: new FormControl(category, {nonNullable: true}),
      sale_price: new FormControl(sale_price, {nonNullable: true}),
      cost_price: new FormControl(cost_price, {nonNullable: true}),
      deposit_amount: new FormControl(deposit_amount, {nonNullable: true}),
      is_returnable: new FormControl(is_returnable, {nonNullable: true}),
      qty_full: new FormControl(qty_full, {nonNullable: true}),
      qty_empty: new FormControl(qty_empty, {nonNullable: true}),
    });
  }

  addOnboardingProduct(): void {
    this.onboardingProducts.push(this.makeProductGroup('Nouveau produit', 'water', 1000, 700, 0, false, 10, 0));
  }

  async submitEmailLogin(): Promise<void> {
    if (this.loginForm.invalid) return;
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const session = await this.auth.loginWithEmail(this.loginForm.controls.email.value);
      this.toast.success(`Bienvenue, ${session.user.full_name}`);
      await this.router.navigateByUrl(session.user.role === 'driver' ? '/deliveries' : '/dashboard');
    } catch (err: unknown) {
      const msg = (err as {error?: {message?: string}})?.error?.message || 'Échec de la connexion.';
      this.errorMsg.set(msg);
    } finally {
      this.loading.set(false);
    }
  }

  async quickDemoLogin(role: Role): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const session = await this.auth.loginAsDemoRole(role);
      this.toast.success(`Connecté en tant que ${session.user.full_name}`);
      await this.router.navigateByUrl(role === 'driver' ? '/deliveries' : '/dashboard');
    } catch {
      this.errorMsg.set('Impossible de démarrer la session de démonstration.');
    } finally {
      this.loading.set(false);
    }
  }

  async submitOnboarding(): Promise<void> {
    if (this.depotStepForm.invalid) return;
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const v = this.depotStepForm.getRawValue();
      await this.auth.completeOnboarding({
        ...v,
        products: this.onboardingProducts.getRawValue(),
      });
      this.toast.success('Votre dépôt est prêt !');
      await this.router.navigateByUrl('/dashboard');
    } catch (err: unknown) {
      const msg = (err as {error?: {message?: string}})?.error?.message || 'Impossible de créer le dépôt.';
      this.errorMsg.set(msg);
    } finally {
      this.loading.set(false);
    }
  }
}
