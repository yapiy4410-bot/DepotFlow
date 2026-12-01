import {ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {Router} from '@angular/router';
import {computeSaleTotals} from '../../core/domain/calculations';
import {buildWhatsAppLink, formatDateTimeCI, formatFCFA} from '../../core/domain/format';
import {
  Customer,
  Driver,
  MobileProvider,
  PaymentMethod,
  Product,
  ProductCategory,
  Sale,
} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';
import {AuthService} from '../../core/services/auth';
import {ExportService} from '../../core/services/export';
import {OfflineService} from '../../core/services/offline';
import {PwaService} from '../../core/services/pwa';
import {TelemetryService} from '../../core/services/telemetry';
import {ToastService} from '../../core/services/toast';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {MoneyText} from '../../shared/components/money-text';
import {ProductPictogram} from '../../shared/components/product-pictogram';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';

interface BasketEntry {
  product: Product;
  quantity: number;
  empties_returned: number;
}

type FilterTab = 'all' | 'favorites' | ProductCategory;

@Component({
  selector: 'app-new-sale-page',
  imports: [
    ReactiveFormsModule,
    MatIconModule,
    ProductPictogram,
    MoneyText,
    SkeletonLoader,
    ErrorState,
    EmptyState,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-4">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Nouvelle vente
          </h1>
          <p class="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Vente comptoir rapide (&lt; 20 s) · Produits favoris en tête
          </p>
        </div>
        <div class="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 self-start max-w-full overflow-x-auto touch-scroll">
          @for (cat of categoryTabs; track cat.key) {
            <button
              type="button"
              (click)="categoryFilter.set(cat.key)"
              class="px-3 py-1.5 rounded-lg text-xs font-semibold min-h-[40px] transition-colors whitespace-nowrap shrink-0"
              [class]="categoryFilter() === cat.key ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'"
            >
              {{ cat.label }}
            </button>
          }
        </div>
      </div>

      @if (loading()) {
        <app-skeleton-loader mode="cards" [count]="4" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadCatalog()" />
      } @else if (products().length === 0) {
        <app-empty-state
          icon="inventory_2"
          title="Aucun produit actif"
          description="Ajoutez d'abord des produits dans le catalogue pour commencer à vendre."
          actionLabel="Gérer les produits"
          (action)="goToProducts()"
        />
      } @else {
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <!-- Left: Product Tap Grid -->
          <div class="lg:col-span-7 space-y-3">
            <div class="relative">
              <mat-icon class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 !text-[18px] !w-[18px] !h-[18px]">search</mat-icon>
              <input
                id="sale-product-search"
                type="text"
                [formControl]="searchCtrl"
                aria-label="Rechercher un produit à vendre"
                placeholder="Rechercher un produit (ex. 6 kg, 12,5 kg, Awa...)"
                class="w-full pl-9 pr-3 py-2.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
              />
            </div>

            @if (filteredProducts().length === 0) {
              <app-empty-state
                icon="search_off"
                title="Aucun produit trouvé"
                description="Essayez une autre catégorie ou videz le champ de recherche."
              />
            } @else {
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                @for (prod of filteredProducts(); track prod.id) {
                  @let qty = basketQty(prod.id);
                  @let emp = basketEmpties(prod.id);
                  <div
                    class="rounded-xl border p-3.5 bg-white dark:bg-slate-900 transition-colors flex flex-col justify-between gap-3"
                    [class]="qty > 0 ? 'border-[#0B5FFF] ring-1 ring-[#0B5FFF]/30' : 'border-slate-200 dark:border-slate-800'"
                  >
                    <div class="flex items-start justify-between gap-2.5">
                      <div class="flex items-start gap-2.5 min-w-0">
                        <app-product-pictogram [category]="prod.category" />
                        <div class="min-w-0">
                          <div class="flex items-center gap-1.5">
                            @if (prod.is_favorite) {
                              <mat-icon class="!text-[15px] !w-[15px] !h-[15px] text-[#F59E0B] shrink-0" aria-hidden="true">star</mat-icon>
                            }
                            <span class="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                              {{ prod.name }}
                            </span>
                          </div>
                          <div class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            Stock :
                            <span class="font-mono font-semibold" [class.text-[#DC2626]]="prod.qty_full === 0">{{ prod.qty_full }}</span>
                            @if (prod.is_returnable) {
                              <span> · Consigne {{ fcfa(prod.deposit_amount) }}</span>
                            }
                          </div>
                        </div>
                      </div>
                      <app-money-text [amount]="prod.sale_price" size="sm" [bold]="true" />
                    </div>

                    <!-- +/- Touch Controls (44px+ targets) -->
                    <div class="flex items-center justify-between gap-2 pt-1">
                      @if (qty === 0) {
                        <button
                          type="button"
                          [disabled]="prod.qty_full <= 0"
                          (click)="incrementProduct(prod)"
                          class="w-full rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-[#0B5FFF] hover:text-white text-slate-900 dark:text-slate-100 font-semibold text-sm min-h-[44px] flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40"
                        >
                          <mat-icon class="!text-[20px] !w-[20px] !h-[20px]">add</mat-icon>
                          <span>{{ prod.qty_full > 0 ? 'Ajouter' : 'Rupture' }}</span>
                        </button>
                      } @else {
                        <div class="w-full space-y-2">
                          <div class="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              (click)="decrementProduct(prod)"
                              aria-label="Retirer un"
                              class="w-12 h-11 rounded-xl border border-slate-300 dark:border-slate-700 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <mat-icon>remove</mat-icon>
                            </button>
                            <span class="text-base font-mono font-bold tabular-nums">{{ qty }}</span>
                            <button
                              type="button"
                              [disabled]="qty >= prod.qty_full"
                              (click)="incrementProduct(prod)"
                              aria-label="Ajouter un"
                              class="w-12 h-11 rounded-xl bg-[#0B5FFF] text-white flex items-center justify-center hover:bg-[#094ED4] disabled:opacity-40"
                            >
                              <mat-icon>add</mat-icon>
                            </button>
                          </div>

                          @if (prod.is_returnable) {
                            <div class="flex items-center justify-between text-xs bg-slate-50 dark:bg-slate-800/70 rounded-lg px-2.5 py-1.5 gap-2">
                              <div class="min-w-0">
                                <span class="text-slate-600 dark:text-slate-300">Vides rendues :</span>
                                @if (emp < qty) {
                                  <div class="text-[11px] font-semibold text-[#D95B00]">
                                    +{{ fcfa((qty - emp) * prod.deposit_amount) }} consigne
                                  </div>
                                }
                              </div>
                              <div class="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  [disabled]="emp <= 0"
                                  (click)="adjustEmpties(prod.id, -1)"
                                  aria-label="Diminuer vides rendues"
                                  class="w-10 h-10 rounded-lg border border-slate-300 dark:border-slate-600 flex items-center justify-center font-bold disabled:opacity-40"
                                >−</button>
                                <span class="font-mono font-semibold w-6 text-center">{{ emp }}</span>
                                <button
                                  type="button"
                                  [disabled]="emp >= qty"
                                  (click)="adjustEmpties(prod.id, 1)"
                                  aria-label="Augmenter vides rendues"
                                  class="w-10 h-10 rounded-lg border border-slate-300 dark:border-slate-600 flex items-center justify-center font-bold disabled:opacity-40"
                                >+</button>
                              </div>
                            </div>
                          }
                        </div>
                      }
                    </div>
                  </div>
                }
              </div>
            }
          </div>

          <!-- Right: Checkout Panel -->
          <div class="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4 lg:sticky lg:top-20">
            <div class="flex items-center justify-between">
              <h2 class="text-base font-bold text-slate-900 dark:text-white">
                Récapitulatif ({{ totalUnits() }})
              </h2>
              @if (basketList().length > 0) {
                <button type="button" (click)="clearBasket()" class="inline-flex items-center gap-1 text-xs font-medium text-[#DC2626] hover:underline">
                  <mat-icon class="!text-[15px] !w-[15px] !h-[15px]">delete_outline</mat-icon>
                  <span>Vider</span>
                </button>
              }
            </div>

            <!-- Customer Selector -->
            <div class="space-y-1.5">
              <div class="flex items-center justify-between">
                <label for="sale-customer-select" class="text-xs font-semibold text-slate-700 dark:text-slate-300">Client</label>
                <button
                  type="button"
                  (click)="quickCustomerOpen.set(!quickCustomerOpen())"
                  class="text-xs font-semibold text-[#0B5FFF] hover:underline"
                >
                  + Nouveau client rapide
                </button>
              </div>
              <select
                id="sale-customer-select"
                [formControl]="customerCtrl"
                class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-h-[44px] text-sm"
              >
                <option value="">Client comptoir (anonyme)</option>
                @for (c of customers(); track c.id) {
                  <option [value]="c.id">
                    {{ c.name }} ({{ c.neighborhood }}) {{ c.balance_due > 0 ? '— Dette ' + fcfa(c.balance_due) : '' }}
                  </option>
                }
              </select>

              @if (selectedCustomer()?.credit_score) {
                <div class="text-xs text-slate-600 dark:text-slate-300 flex items-center justify-between gap-2">
                  <span>Niveau de risque : <strong>{{ selectedCustomer()!.credit_score!.risk_label }}</strong></span>
                  <span class="text-[11px] text-slate-400">Informatif</span>
                </div>
              }
              @if (selectedCustomer()?.is_blocked) {
                <div class="text-xs text-[#DC2626] font-medium">
                  Crédit bloqué pour ce client : paiement intégral requis.
                </div>
              }

              @if (quickCustomerOpen()) {
                <form [formGroup]="quickCustForm" (ngSubmit)="createQuickCustomer()" class="rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-2 bg-slate-50 dark:bg-slate-800/50">
                  <div>
                    <label for="quick-cust-name" class="sr-only">Nom du client</label>
                    <input id="quick-cust-name" type="text" formControlName="name" placeholder="Nom du client *" class="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs bg-white dark:bg-slate-900 min-h-[40px]" />
                  </div>
                  <div class="grid grid-cols-2 gap-2">
                    <div>
                      <label for="quick-cust-phone" class="sr-only">Téléphone</label>
                      <input id="quick-cust-phone" type="tel" formControlName="phone" placeholder="07 XX XX XX XX *" class="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs bg-white dark:bg-slate-900 min-h-[40px]" />
                    </div>
                    <div>
                      <label for="quick-cust-hood" class="sr-only">Quartier</label>
                      <input id="quick-cust-hood" type="text" formControlName="neighborhood" placeholder="Quartier" class="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs bg-white dark:bg-slate-900 min-h-[40px]" />
                    </div>
                  </div>
                  <button
                    type="submit"
                    [disabled]="quickCustForm.invalid || savingCustomer()"
                    class="w-full rounded-lg bg-[#0B5FFF] text-white text-xs font-semibold py-2 min-h-[38px]"
                  >
                    {{ savingCustomer() ? 'Enregistrement...' : 'Créer et sélectionner' }}
                  </button>
                </form>
              }
            </div>

            <!-- Payment Method -->
            <div class="space-y-2">
              <span class="block text-xs font-semibold text-slate-700 dark:text-slate-300">Mode de règlement</span>
              <div class="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  (click)="setPaymentPreset('cash')"
                  class="rounded-xl border px-2 py-2.5 min-h-[44px] text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1"
                  [class]="paymentMode() === 'cash' ? 'border-[#0B5FFF] bg-[#0B5FFF]/10 text-[#0B5FFF]' : 'border-slate-200 dark:border-slate-700'"
                >
                  <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">payments</mat-icon>
                  <span>Espèces</span>
                </button>
                <button
                  type="button"
                  (click)="setPaymentPreset('mobile_money')"
                  class="rounded-xl border px-2 py-2.5 min-h-[44px] text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1"
                  [class]="paymentMode() === 'mobile_money' ? 'border-[#0B5FFF] bg-[#0B5FFF]/10 text-[#0B5FFF]' : 'border-slate-200 dark:border-slate-700'"
                >
                  <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">smartphone</mat-icon>
                  <span>Mobile</span>
                </button>
                <button
                  type="button"
                  (click)="setPaymentPreset('credit')"
                  class="rounded-xl border px-2 py-2.5 min-h-[44px] text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1"
                  [class]="paymentMode() === 'credit' ? 'border-[#FF7A1A] bg-[#FF7A1A]/10 text-[#D95B00]' : 'border-slate-200 dark:border-slate-700'"
                >
                  <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">schedule</mat-icon>
                  <span>Crédit</span>
                </button>
              </div>

              @if (paymentMode() === 'mobile_money') {
                <div class="grid grid-cols-4 gap-1.5">
                  @for (prov of mobileProviders; track prov.key) {
                    <button
                      type="button"
                      (click)="mobileProvider.set(prov.key)"
                      class="rounded-lg border py-2 text-[11px] font-semibold"
                      [class]="mobileProvider() === prov.key ? 'border-[#0B5FFF] bg-[#0B5FFF]/10 text-[#0B5FFF]' : 'border-slate-200 dark:border-slate-700'"
                    >
                      {{ prov.label }}
                    </button>
                  }
                </div>
              }
            </div>

            <!-- Discount & Paid Amount -->
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label for="sale-discount-input" class="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Remise (FCFA)</label>
                <input
                  id="sale-discount-input"
                  type="number"
                  min="0"
                  [formControl]="discountCtrl"
                  class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 min-h-[44px] text-sm font-mono"
                />
              </div>
              <div>
                <label for="sale-paid-input" class="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Montant payé (FCFA)</label>
                <input
                  id="sale-paid-input"
                  type="number"
                  min="0"
                  [formControl]="paidAmountCtrl"
                  (input)="paidAmountTouched.set(true)"
                  class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 min-h-[44px] text-sm font-mono font-semibold"
                />
              </div>
            </div>

            @if (discountWarning()) {
              <div class="text-xs text-[#DC2626] font-medium">{{ discountWarning() }}</div>
            }

            <!-- Delivery Toggle -->
            <div class="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2">
              <label for="sale-delivery-toggle" class="flex items-center justify-between cursor-pointer min-h-[40px]">
                <span class="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-2">
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">local_shipping</mat-icon>
                  <span>À livrer au client</span>
                </span>
                <input
                  id="sale-delivery-toggle"
                  type="checkbox"
                  [formControl]="isDeliveryCtrl"
                  class="w-5 h-5 rounded accent-[#0B5FFF]"
                />
              </label>

              @if (isDeliveryCtrl.value) {
                <div class="space-y-2 pt-1">
                  <div>
                    <label for="sale-delivery-address" class="sr-only">Adresse de livraison</label>
                    <input
                      id="sale-delivery-address"
                      type="text"
                      [formControl]="deliveryAddressCtrl"
                      placeholder="Adresse / repère de livraison"
                      class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 min-h-[42px] text-xs"
                    />
                  </div>
                  <div>
                    <label for="sale-driver-select" class="sr-only">Livreur</label>
                    <select
                      id="sale-driver-select"
                      [formControl]="driverCtrl"
                      class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 min-h-[42px] text-xs"
                    >
                      <option value="">Assigner un livreur plus tard</option>
                      @for (d of drivers(); track d.id) {
                        <option [value]="d.id">{{ d.name }} ({{ d.vehicle }})</option>
                      }
                    </select>
                  </div>
                </div>
              }
            </div>

            <!-- Totals Breakdown -->
            <div class="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-1.5 text-sm">
              <div class="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Sous-total produits</span>
                <app-money-text [amount]="totals().subtotal" size="sm" tone="muted" />
              </div>
              @if (totals().discount > 0) {
                <div class="flex justify-between text-[#16A34A]">
                  <span>Remise</span>
                  <app-money-text [amount]="-totals().discount" size="sm" tone="success" />
                </div>
              }
              @if (totals().deposit_total > 0) {
                <div class="flex justify-between text-[#D95B00]">
                  <span>Consignes bouteilles</span>
                  <app-money-text [amount]="totals().deposit_total" [signed]="true" size="sm" tone="warning" />
                </div>
              }
              <div class="flex justify-between items-center text-lg font-bold text-slate-900 dark:text-white pt-1 border-t border-slate-100 dark:border-slate-800">
                <span>Total à payer</span>
                <app-money-text [amount]="totals().total_due" size="lg" [bold]="true" />
              </div>
              @if (creditRemaining() > 0) {
                <div class="flex justify-between text-xs font-semibold text-[#D95B00]">
                  <span>Reste à crédit</span>
                  <app-money-text [amount]="creditRemaining()" size="xs" tone="warning" [bold]="true" />
                </div>
              }
            </div>

            <button
              type="button"
              [disabled]="submitting() || basketList().length === 0 || !!discountWarning()"
              (click)="submitSale()"
              class="w-full rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white font-semibold py-3 px-4 min-h-[50px] text-base flex items-center justify-center gap-2 transition-colors disabled:opacity-45"
            >
              <mat-icon>check_circle</mat-icon>
              <span>{{ submitting() ? 'Validation...' : 'Valider la vente' }}</span>
            </button>
          </div>
        </div>
      }

      <!-- Shareable Receipt Modal after Successful Sale -->
      @if (completedSale()) {
        <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Fermer le reçu"
            (click)="completedSale.set(null)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <div class="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div class="flex items-center gap-3">
              <div class="w-11 h-11 rounded-xl bg-[#16A34A]/12 text-[#16A34A] flex items-center justify-center shrink-0">
                <mat-icon>check_circle</mat-icon>
              </div>
              <div class="min-w-0">
                <h3 class="text-base font-bold text-slate-900 dark:text-white">
                  Reçu {{ completedSale()!.number }}
                </h3>
                <p class="text-xs text-slate-500">{{ formatDateTime(completedSale()!.date) }}</p>
              </div>
            </div>

            <div class="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5 text-sm">
              <div class="flex justify-between">
                <span class="text-slate-500">Client</span>
                <span class="font-medium">{{ completedSale()!.customer_name }}</span>
              </div>

              @if ((completedSale()!.items ?? []).length > 0) {
                <div class="border-t border-slate-100 dark:border-slate-800 pt-2 space-y-1.5">
                  @for (item of completedSale()!.items ?? []; track item.id) {
                    <div class="flex justify-between gap-2 text-xs">
                      <span class="text-slate-700 dark:text-slate-300">
                        {{ item.quantity }}× {{ item.product_name }}
                        @if (item.deposits_charged > 0) {
                          <span class="text-[#D95B00]">(+consigne {{ fcfa(item.deposits_charged) }})</span>
                        }
                      </span>
                      <span class="font-mono font-semibold shrink-0">{{ fcfa(item.line_total) }}</span>
                    </div>
                  }
                </div>
              }

              <div class="border-t border-slate-100 dark:border-slate-800 pt-2 space-y-1">
                @if (completedSale()!.deposit_total > 0) {
                  <div class="flex justify-between text-xs text-[#D95B00]">
                    <span>Consignes facturées</span>
                    <span class="font-mono">+{{ fcfa(completedSale()!.deposit_total) }}</span>
                  </div>
                }
                <div class="flex justify-between">
                  <span class="text-slate-500">Total dû</span>
                  <app-money-text [amount]="completedSale()!.total_due" size="sm" [bold]="true" />
                </div>
                <div class="flex justify-between">
                  <span class="text-slate-500">Payé</span>
                  <app-money-text [amount]="completedSale()!.paid_amount" size="sm" tone="success" [bold]="true" />
                </div>
              </div>
            </div>

            <div class="grid grid-cols-3 gap-2">
              <button
                type="button"
                (click)="downloadReceipt()"
                class="rounded-xl border border-slate-300 dark:border-slate-700 py-2.5 px-2 min-h-[44px] text-xs font-semibold flex items-center justify-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">picture_as_pdf</mat-icon>
                <span>PDF</span>
              </button>
              <button
                type="button"
                (click)="shareOrCopyReceipt()"
                class="rounded-xl border border-slate-300 dark:border-slate-700 py-2.5 px-2 min-h-[44px] text-xs font-semibold flex items-center justify-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">content_copy</mat-icon>
                <span>Partager</span>
              </button>
              <a
                [href]="whatsAppReceiptLink()"
                target="_blank"
                rel="noopener"
                class="rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white py-2.5 px-2 min-h-[44px] text-xs font-semibold flex items-center justify-center gap-1"
              >
                <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">share</mat-icon>
                <span>WhatsApp</span>
              </a>
            </div>

            <button
              type="button"
              (click)="completedSale.set(null)"
              class="w-full rounded-xl bg-[#0B5FFF] text-white font-semibold py-2.5 min-h-[44px] text-sm"
            >
              Nouvelle vente
            </button>
          </div>
        </div>
      }
    </div>
  `,
})
export class NewSalePage implements OnInit, OnDestroy {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly offline = inject(OfflineService);
  private readonly pwa = inject(PwaService);
  private readonly telemetry = inject(TelemetryService);
  private readonly toast = inject(ToastService);
  private readonly exportSvc = inject(ExportService);
  private readonly router = inject(Router);

  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly submitting = signal(false);
  readonly products = signal<Product[]>([]);
  readonly customers = signal<Customer[]>([]);
  readonly drivers = signal<Driver[]>([]);
  readonly categoryFilter = signal<FilterTab>('all');
  readonly searchQuery = signal('');
  readonly basket = signal<Map<string, BasketEntry>>(new Map());
  readonly paymentMode = signal<'cash' | 'mobile_money' | 'credit'>('cash');
  readonly mobileProvider = signal<MobileProvider>('orange');
  readonly quickCustomerOpen = signal(false);
  readonly savingCustomer = signal(false);
  readonly completedSale = signal<Sale | null>(null);
  readonly paidAmountTouched = signal(false);

  private currentClientUuid = this.generateUuid();
  private funnelStartMs: number | null = null;
  private funnelProductTracked = false;
  private funnelCustomerTracked = false;
  private funnelPaymentTracked = false;
  private funnelStartTracked = false;

  readonly searchCtrl = new FormControl('', {nonNullable: true});
  readonly customerCtrl = new FormControl('', {nonNullable: true});
  readonly discountCtrl = new FormControl(0, {nonNullable: true});
  readonly paidAmountCtrl = new FormControl(0, {nonNullable: true});
  readonly isDeliveryCtrl = new FormControl(false, {nonNullable: true});
  readonly deliveryAddressCtrl = new FormControl('', {nonNullable: true});
  readonly driverCtrl = new FormControl('', {nonNullable: true});

  readonly discountSignal = signal(0);
  readonly paidAmountSignal = signal(0);
  readonly selectedCustomerIdSignal = signal('');

  readonly quickCustForm = new FormGroup({
    name: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    phone: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    neighborhood: new FormControl('Commerce', {nonNullable: true}),
  });

  readonly categoryTabs: {key: FilterTab; label: string}[] = [
    {key: 'all', label: 'Tout'},
    {key: 'favorites', label: 'Favoris'},
    {key: 'gas', label: 'Gaz'},
    {key: 'water', label: 'Eau'},
    {key: 'accessory', label: 'Accessoires'},
  ];

  readonly mobileProviders: {key: MobileProvider; label: string}[] = [
    {key: 'orange', label: 'Orange'},
    {key: 'mtn', label: 'MTN'},
    {key: 'wave', label: 'Wave'},
    {key: 'moov', label: 'Moov'},
  ];

  readonly filteredProducts = computed(() => {
    const f = this.categoryFilter();
    const q = this.searchQuery().trim().toLowerCase();
    return this.products()
      .filter((p) => {
        if (f === 'favorites' && !p.is_favorite) return false;
        if (f !== 'all' && f !== 'favorites' && p.category !== f) return false;
        if (q) {
          const hay = `${p.name} ${p.brand} ${p.size}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => Number(b.is_favorite) - Number(a.is_favorite) || a.name.localeCompare(b.name));
  });

  readonly basketList = computed(() => Array.from(this.basket().values()));

  readonly totalUnits = computed(() =>
    this.basketList().reduce((acc, b) => acc + b.quantity, 0),
  );

  readonly selectedCustomer = computed(() => {
    const id = this.selectedCustomerIdSignal();
    return this.customers().find((c) => c.id === id) ?? null;
  });

  readonly totals = computed(() => {
    const list = this.basketList();
    if (list.length === 0) {
      return {
        items: [],
        subtotal: 0,
        discount: 0,
        discount_percent: 0,
        deposit_total: 0,
        total_due: 0,
        cogs: 0,
        gross_margin: 0,
      };
    }
    const map = new Map(this.products().map((p) => [p.id, p]));
    return computeSaleTotals(
      list.map((b) => ({
        product_id: b.product.id,
        quantity: b.quantity,
        empties_returned: b.empties_returned,
      })),
      this.discountSignal(),
      map,
    );
  });

  readonly creditRemaining = computed(() =>
    Math.max(0, this.totals().total_due - Math.max(0, this.paidAmountSignal())),
  );

  readonly discountWarning = computed(() => {
    const pct = this.totals().discount_percent;
    if (pct > 10 && !this.auth.can('apply_high_discount')) {
      return `Remise de ${pct}% > 10% : réservée au gérant ou propriétaire.`;
    }
    return '';
  });

  constructor() {
    this.searchCtrl.valueChanges.subscribe((v) => this.searchQuery.set(v));
    this.discountCtrl.valueChanges.subscribe((v) => {
      this.discountSignal.set(Math.max(0, Math.round(Number(v) || 0)));
      if (this.paymentMode() !== 'credit' && !this.paidAmountTouched()) {
        this.paidAmountCtrl.setValue(this.totals().total_due, {emitEvent: true});
      }
    });
    this.paidAmountCtrl.valueChanges.subscribe((v) => {
      this.paidAmountSignal.set(Math.max(0, Math.round(Number(v) || 0)));
    });
    this.customerCtrl.valueChanges.subscribe((id) => {
      this.selectedCustomerIdSignal.set(id);
      if (id && !this.funnelCustomerTracked) {
        this.funnelCustomerTracked = true;
        void this.telemetry.trackUsage('sale_funnel_customer_selected', '/new-sale', null, {
          has_customer: true,
        });
      }
      const cust = this.customers().find((c) => c.id === id);
      if (cust && !this.deliveryAddressCtrl.value) {
        this.deliveryAddressCtrl.setValue(`${cust.address}, ${cust.neighborhood}`);
      }
    });
  }

  ngOnInit(): void {
    void this.loadCatalog();
  }

  ngOnDestroy(): void {
    if (this.basketList().length > 0 && this.funnelStartMs !== null) {
      const elapsed = Math.max(0, Date.now() - this.funnelStartMs);
      void this.telemetry.trackUsage('sale_funnel_abandoned', '/new-sale', elapsed, {
        items_count: this.totalUnits(),
      });
    }
  }

  goToProducts(): void {
    void this.router.navigateByUrl('/products');
  }

  private generateUuid(): string {
    return typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `uuid-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }

  async loadCatalog(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const [prodRes, custRes, drvRes] = await Promise.all([
        this.api.get<{items: Product[]}>('/products'),
        this.api.get<{items: Customer[]}>('/customers'),
        this.api.get<{items: Driver[]}>('/drivers'),
      ]);
      this.products.set(prodRes.items);
      this.customers.set(custRes.items);
      this.drivers.set(drvRes.items);
      this.offline.cacheProducts(prodRes.items);
      this.offline.cacheCustomers(custRes.items);
    } catch (err) {
      const cachedProds = this.offline.getCachedProducts();
      const cachedCusts = this.offline.getCachedCustomers();
      if (cachedProds.length > 0) {
        this.products.set(cachedProds);
        this.customers.set(cachedCusts);
        this.toast.warning('Mode hors ligne', 'Utilisation du catalogue en cache.');
      } else {
        this.errorMsg.set(
          err instanceof AppApiError ? err.message : 'Impossible de charger les produits.',
        );
      }
    } finally {
      this.loading.set(false);
      if (!this.funnelStartTracked && this.products().length > 0) {
        this.funnelStartTracked = true;
        void this.telemetry.trackUsage('sale_funnel_start', '/new-sale');
      }
    }
  }

  basketQty(productId: string): number {
    return this.basket().get(productId)?.quantity ?? 0;
  }

  basketEmpties(productId: string): number {
    return this.basket().get(productId)?.empties_returned ?? 0;
  }

  incrementProduct(prod: Product): void {
    const next = new Map(this.basket());
    const cur = next.get(prod.id);
    const curQty = cur?.quantity ?? 0;
    if (curQty >= prod.qty_full) return;
    const newQty = curQty + 1;
    const newEmpties = prod.is_returnable ? (cur ? cur.empties_returned + 1 : 1) : 0;
    next.set(prod.id, {
      product: prod,
      quantity: newQty,
      empties_returned: Math.min(newQty, newEmpties),
    });
    this.basket.set(next);
    if (this.funnelStartMs === null) {
      this.funnelStartMs = Date.now();
    }
    if (!this.funnelProductTracked) {
      this.funnelProductTracked = true;
      void this.telemetry.trackUsage('sale_funnel_product_added', '/new-sale', null, {
        category: prod.category,
      });
    }
    this.syncPaidAmount();
  }

  decrementProduct(prod: Product): void {
    const next = new Map(this.basket());
    const cur = next.get(prod.id);
    if (!cur) return;
    if (cur.quantity <= 1) {
      next.delete(prod.id);
    } else {
      const newQty = cur.quantity - 1;
      next.set(prod.id, {
        product: prod,
        quantity: newQty,
        empties_returned: Math.min(newQty, cur.empties_returned),
      });
    }
    this.basket.set(next);
    this.syncPaidAmount();
  }

  adjustEmpties(productId: string, delta: number): void {
    const next = new Map(this.basket());
    const cur = next.get(productId);
    if (!cur) return;
    const updated = Math.max(0, Math.min(cur.quantity, cur.empties_returned + delta));
    next.set(productId, {...cur, empties_returned: updated});
    this.basket.set(next);
    this.syncPaidAmount();
  }

  setPaymentPreset(mode: 'cash' | 'mobile_money' | 'credit'): void {
    this.paymentMode.set(mode);
    this.paidAmountTouched.set(false);
    if (mode === 'credit') {
      this.paidAmountCtrl.setValue(0);
    } else {
      this.paidAmountCtrl.setValue(this.totals().total_due);
    }
    if (!this.funnelPaymentTracked) {
      this.funnelPaymentTracked = true;
      void this.telemetry.trackUsage('sale_funnel_payment_chosen', '/new-sale', null, {
        payment_preset: mode,
      });
    }
  }

  private syncPaidAmount(): void {
    if (this.paymentMode() !== 'credit' && !this.paidAmountTouched()) {
      this.paidAmountCtrl.setValue(this.totals().total_due);
    }
  }

  clearBasket(): void {
    this.basket.set(new Map());
    this.paidAmountTouched.set(false);
    this.discountCtrl.setValue(0);
    this.paidAmountCtrl.setValue(0);
  }

  async createQuickCustomer(): Promise<void> {
    if (this.quickCustForm.invalid) return;
    this.savingCustomer.set(true);
    try {
      const created = await this.api.post<Customer>('/customers', {
        ...this.quickCustForm.getRawValue(),
        type: 'individual',
        credit_limit: 25000,
      });
      this.customers.update((list) => [created, ...list]);
      this.customerCtrl.setValue(created.id);
      this.quickCustomerOpen.set(false);
      this.quickCustForm.reset({name: '', phone: '', neighborhood: 'Commerce'});
      this.toast.success('Client ajouté');
    } catch (err) {
      this.toast.error('Erreur client', err instanceof Error ? err.message : 'Vérifiez le numéro');
    } finally {
      this.savingCustomer.set(false);
    }
  }

  async submitSale(): Promise<void> {
    if (this.submitting() || this.basketList().length === 0) return;

    const totalDue = this.totals().total_due;
    const paidAmount = Math.min(totalDue, Math.max(0, Math.round(Number(this.paidAmountCtrl.value) || 0)));
    if (paidAmount < totalDue && !this.customerCtrl.value) {
      this.toast.error(
        'Client obligatoire',
        'Sélectionnez ou créez un client pour une vente à crédit ou partielle.',
      );
      return;
    }

    const method: PaymentMethod = this.paymentMode() === 'mobile_money' ? 'mobile_money' : 'cash';
    const payload = {
      client_uuid: this.currentClientUuid,
      customer_id: this.customerCtrl.value || null,
      channel: this.isDeliveryCtrl.value ? ('delivery' as const) : ('counter' as const),
      items: this.basketList().map((b) => ({
        product_id: b.product.id,
        quantity: b.quantity,
        empties_returned: b.empties_returned,
      })),
      discount: this.totals().discount,
      paid_amount: paidAmount,
      payment_method: method,
      mobile_provider: method === 'mobile_money' ? this.mobileProvider() : null,
      delivery_address: this.deliveryAddressCtrl.value,
      delivery_fee: 500,
      driver_id: this.driverCtrl.value || null,
    };

    this.submitting.set(true);
    try {
      if (!this.pwa.isOnline()) {
        this.offline.enqueueSale({
          client_uuid: this.currentClientUuid,
          created_at: new Date().toISOString(),
          total_due: totalDue,
          customer_label: this.selectedCustomer()?.name ?? 'Client comptoir',
          payload,
        });
        this.toast.warning(
          'Vente enregistrée hors ligne',
          'Elle sera synchronisée automatiquement au retour du réseau.',
        );
        this.resetFormForNextSale();
        return;
      }

      const res = await this.api.post<{sale: Sale; warning?: string}>('/sales', payload);
      const saleDurationMs =
        this.funnelStartMs !== null ? Math.max(500, Date.now() - this.funnelStartMs) : null;
      void this.telemetry.trackUsage('sale_funnel_completed', '/new-sale', saleDurationMs, {
        channel: payload.channel,
        payment_method: method,
        items_count: this.totalUnits(),
      });
      if (res.warning) {
        this.toast.warning('Plafond de crédit dépassé', res.warning);
      } else {
        this.toast.success(`Vente ${res.sale.number} validée`);
      }
      this.completedSale.set(res.sale);
      this.resetFormForNextSale();
      void this.loadCatalog();
    } catch (err) {
      if (err instanceof AppApiError && err.status === 0) {
        this.offline.enqueueSale({
          client_uuid: this.currentClientUuid,
          created_at: new Date().toISOString(),
          total_due: totalDue,
          customer_label: this.selectedCustomer()?.name ?? 'Client comptoir',
          payload,
        });
        this.toast.warning(
          'Réseau indisponible : vente mise en file locale',
          'Synchronisation automatique dès le retour de la connexion.',
        );
        this.resetFormForNextSale();
      } else {
        this.toast.error(
          'Vente refusée',
          err instanceof Error ? err.message : 'Erreur lors de l\'enregistrement.',
        );
      }
    } finally {
      this.submitting.set(false);
    }
  }

  private resetFormForNextSale(): void {
    this.currentClientUuid = this.generateUuid();
    this.funnelStartMs = null;
    this.funnelProductTracked = false;
    this.funnelCustomerTracked = false;
    this.funnelPaymentTracked = false;
    this.clearBasket();
    this.customerCtrl.setValue('');
    this.isDeliveryCtrl.setValue(false);
    this.deliveryAddressCtrl.setValue('');
    this.driverCtrl.setValue('');
    this.paymentMode.set('cash');
  }

  async downloadReceipt(): Promise<void> {
    const sale = this.completedSale();
    if (!sale) return;
    await this.exportSvc.downloadSaleReceiptPdf(sale, this.auth.depot());
  }

  buildReceiptText(sale: Sale): string {
    const depotName = this.auth.depot()?.name || 'DepotFlow';
    const lines = [
      `${depotName} — Reçu ${sale.number}`,
      `Date : ${formatDateTimeCI(sale.date)}`,
      `Client : ${sale.customer_name || 'Client comptoir'}`,
      '---',
      ...(sale.items ?? []).map(
        (i) =>
          `${i.quantity}x ${i.product_name} : ${formatFCFA(i.line_total)}${i.deposits_charged > 0 ? ` (dont consigne ${formatFCFA(i.deposits_charged)})` : ''}`,
      ),
      '---',
      `Total dû : ${formatFCFA(sale.total_due)}`,
      `Payé : ${formatFCFA(sale.paid_amount)}`,
    ];
    const rest = Math.max(0, sale.total_due - sale.paid_amount);
    if (rest > 0) {
      lines.push(`Reste dû : ${formatFCFA(rest)}`);
    }
    lines.push('Merci pour votre confiance !');
    return lines.join('\n');
  }

  async shareOrCopyReceipt(): Promise<void> {
    const sale = this.completedSale();
    if (!sale) return;
    const text = this.buildReceiptText(sale);
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({
          title: `Reçu ${sale.number}`,
          text,
        });
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        this.toast.success('Reçu copié', 'Texte du reçu prêt à être collé.');
        return;
      }
      this.toast.info('Partage', 'Utilisez le bouton WhatsApp ou PDF.');
    } catch {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        this.toast.success('Reçu copié');
      }
    }
  }

  whatsAppReceiptLink(): string {
    const sale = this.completedSale();
    if (!sale) return '#';
    const msg = this.buildReceiptText(sale);
    const phone = this.customers().find((c) => c.id === sale.customer_id)?.phone ?? '';
    return phone ? buildWhatsAppLink(phone, msg) : `https://wa.me/?text=${encodeURIComponent(msg)}`;
  }

  fcfa(v: number): string {
    return formatFCFA(v);
  }

  formatDateTime(iso: string): string {
    return formatDateTimeCI(iso);
  }
}
