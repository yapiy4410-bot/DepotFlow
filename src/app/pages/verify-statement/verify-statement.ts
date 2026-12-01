import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  inject,
  signal,
} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {ActivatedRoute, RouterLink} from '@angular/router';
import {formatDateTimeCI, formatFCFA} from '../../core/domain/format';
import {PublicStatementVerificationResult} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';

@Component({
  selector: 'app-verify-statement-page',
  imports: [ReactiveFormsModule, MatIconModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="min-h-dvh bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 py-6 px-3 sm:px-6 pt-safe pb-safe">
      <div class="max-w-3xl mx-auto space-y-5">
        <header class="flex items-center justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <div class="w-9 h-9 rounded-xl bg-[#0B5FFF] text-white flex items-center justify-center font-display font-bold text-base">
              D
            </div>
            <div>
              <div class="font-display font-bold text-base">DepotFlow — Vérification publique</div>
              <div class="text-xs text-slate-500 dark:text-slate-400">
                Contrôle cryptographique SHA-256 des relevés de revenus (aucune donnée client exposée)
              </div>
            </div>
          </div>
          <a
            routerLink="/login"
            class="text-xs font-semibold text-[#0B5FFF] hover:underline whitespace-nowrap"
          >
            Espace dépôt
          </a>
        </header>

        <!-- Search / Lookup Form -->
        <form
          (ngSubmit)="verifyByCode()"
          class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3"
        >
          <div class="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              [formControl]="codeCtrl"
              placeholder="Code ou référence (ex. DFV-A1B2C3D4E5 ou REL-2026-0001)"
              class="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 min-h-[44px] text-sm font-mono uppercase"
            />
            <button
              type="submit"
              [disabled]="loading() || !codeCtrl.value.trim()"
              class="rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm disabled:opacity-50"
            >
              {{ loading() ? 'Vérification...' : 'Vérifier' }}
            </button>
          </div>
          @if (rateLimitError()) {
            <div class="rounded-xl bg-[#DC2626]/10 border border-[#DC2626]/30 text-[#DC2626] p-3 text-xs font-medium">
              {{ rateLimitError() }}
            </div>
          }
        </form>

        <!-- Verification Verdict -->
        @if (result()) {
          @let res = result()!;
          <div
            class="rounded-2xl border p-5 space-y-3"
            [class]="
              res.verdict === 'authentic'
                ? 'border-[#16A34A]/40 bg-[#16A34A]/8 dark:bg-[#16A34A]/15'
                : 'border-[#DC2626]/40 bg-[#DC2626]/8 dark:bg-[#DC2626]/15'
            "
          >
            <div class="flex items-start gap-3">
              <div
                class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 text-white"
                [class]="res.verdict === 'authentic' ? 'bg-[#16A34A]' : 'bg-[#DC2626]'"
              >
                <mat-icon>{{ res.verdict === 'authentic' ? 'verified' : res.verdict === 'revoked' ? 'block' : 'gpp_bad' }}</mat-icon>
              </div>
              <div class="space-y-1 min-w-0">
                <div class="text-base font-bold">
                  Statut : {{ res.status_label }}
                </div>
                <p class="text-sm text-slate-700 dark:text-slate-200">{{ res.message }}</p>
                @if (res.mismatches && res.mismatches.length > 0) {
                  <ul class="list-disc pl-5 text-xs text-[#DC2626] dark:text-[#FCA5A5] space-y-0.5 pt-1">
                    @for (m of res.mismatches; track m) {
                      <li>{{ m }}</li>
                    }
                  </ul>
                }
              </div>
            </div>
          </div>

          @if (res.statement) {
            @let st = res.statement;
            <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <div class="text-sm font-bold">{{ st.depot_name }} ({{ st.depot_city }})</div>
                  <div class="text-xs text-slate-500">
                    Réf. <span class="font-mono font-semibold">{{ st.reference_number }}</span> · {{ st.period_months }} mois ({{ st.period_start_label }} – {{ st.period_end_label }})
                  </div>
                </div>
                <div class="text-xs text-slate-500">
                  Émis le {{ formatDateTime(st.generated_at) }}
                </div>
              </div>

              <div class="rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800/60 px-3.5 py-2.5 text-xs font-semibold text-amber-900 dark:text-amber-200">
                {{ st.disclaimer }}
              </div>

              <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div class="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
                  <div class="text-slate-500">CA hors consignes</div>
                  <div class="font-mono font-bold text-sm mt-0.5">{{ fcfa(st.totals.revenue_excl_deposit) }}</div>
                </div>
                <div class="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
                  <div class="text-slate-500">Marge brute</div>
                  <div class="font-mono font-bold text-sm text-[#0B5FFF] mt-0.5">{{ fcfa(st.totals.gross_margin) }}</div>
                </div>
                <div class="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
                  <div class="text-slate-500">Dépenses</div>
                  <div class="font-mono font-bold text-sm text-[#D95B00] mt-0.5">{{ fcfa(st.totals.expenses_total) }}</div>
                </div>
                <div class="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
                  <div class="text-slate-500">Bénéfice net estimé</div>
                  <div class="font-mono font-bold text-sm text-[#16A34A] mt-0.5">{{ fcfa(st.totals.net_profit) }}</div>
                </div>
              </div>

              <div class="text-xs space-y-1">
                <div class="font-semibold text-slate-700 dark:text-slate-300">Synthèse analytique relue :</div>
                <p class="text-slate-600 dark:text-slate-400 leading-relaxed">{{ st.ai_summary }}</p>
              </div>

              <div class="text-[11px] font-mono text-slate-500 break-all border-t border-slate-100 dark:border-slate-800 pt-3">
                Empreinte SHA-256 : {{ st.sha256_hash }}
              </div>
            </div>

            <!-- Integrity Verifier (PDF upload + manual figures tamper check) -->
            <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div>
                <h2 class="text-sm font-bold">Contrôler l'intégrité d'un PDF ou d'un chiffre</h2>
                <p class="text-xs text-slate-500">
                  Importez le fichier PDF reçu ou vérifiez les montants imprimés dessus : la moindre modification fait échouer le contrôle.
                </p>
              </div>

              <div class="flex flex-wrap items-center gap-3">
                <label class="inline-flex items-center gap-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-4 py-2.5 min-h-[44px] text-xs font-semibold cursor-pointer">
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">upload_file</mat-icon>
                  <span>{{ checking() ? 'Analyse...' : 'Vérifier un fichier PDF' }}</span>
                  <input type="file" accept="application/pdf,.pdf" class="hidden" [disabled]="checking()" (change)="verifyUploadedPdf($event)" />
                </label>
              </div>

              <form [formGroup]="integrityForm" (ngSubmit)="verifyFigures()" class="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <label for="verif-ca" class="block text-[11px] text-slate-500 mb-1">CA hors consignes sur PDF</label>
                  <input id="verif-ca" type="number" formControlName="revenue_excl_deposit" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 min-h-[42px] text-xs font-mono bg-transparent" />
                </div>
                <div>
                  <label for="verif-net" class="block text-[11px] text-slate-500 mb-1">Bénéfice net sur PDF</label>
                  <input id="verif-net" type="number" formControlName="net_profit" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 min-h-[42px] text-xs font-mono bg-transparent" />
                </div>
                <div>
                  <label for="verif-hash" class="block text-[11px] text-slate-500 mb-1">Empreinte SHA-256</label>
                  <input id="verif-hash" type="text" formControlName="hash" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 min-h-[42px] text-xs font-mono bg-transparent" />
                </div>
                <div class="sm:col-span-3 flex justify-end">
                  <button
                    type="submit"
                    [disabled]="checking()"
                    class="rounded-xl border border-[#0B5FFF] text-[#0B5FFF] hover:bg-[#0B5FFF]/5 px-4 py-2 min-h-[40px] text-xs font-semibold"
                  >
                    Contrôler ces valeurs
                  </button>
                </div>
              </form>
            </div>
          }
        }
      </div>
    </div>
  `,
})
export class VerifyStatementPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);

  readonly loading = signal(false);
  readonly checking = signal(false);
  readonly rateLimitError = signal('');
  readonly result = signal<PublicStatementVerificationResult | null>(null);

  readonly codeCtrl = new FormControl('', {nonNullable: true});
  readonly integrityForm = new FormGroup({
    revenue_excl_deposit: new FormControl<number | null>(null),
    net_profit: new FormControl<number | null>(null),
    hash: new FormControl('', {nonNullable: true}),
  });

  ngOnInit(): void {
    const code = this.route.snapshot.paramMap.get('code') || '';
    const hash = this.route.snapshot.queryParamMap.get('h') || '';
    if (code) {
      this.codeCtrl.setValue(code);
      if (hash) {
        this.integrityForm.patchValue({hash});
      }
      void this.runLookup(code, hash);
    }
  }

  async verifyByCode(): Promise<void> {
    const code = this.codeCtrl.value.trim();
    if (!code) return;
    await this.runLookup(code);
  }

  private async runLookup(code: string, hash?: string): Promise<void> {
    this.loading.set(true);
    this.rateLimitError.set('');
    try {
      const qs = hash ? `?h=${encodeURIComponent(hash)}` : '';
      const res = await this.api.get<PublicStatementVerificationResult>(
        `/public/verify/${encodeURIComponent(code)}${qs}`,
      );
      this.result.set(res);
      if (res.statement) {
        this.integrityForm.patchValue({
          revenue_excl_deposit: res.statement.totals.revenue_excl_deposit,
          net_profit: res.statement.totals.net_profit,
          hash: hash || res.statement.sha256_hash,
        });
      }
    } catch (err) {
      this.rateLimitError.set(
        err instanceof AppApiError ? err.message : 'Vérification temporairement indisponible.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  async verifyFigures(): Promise<void> {
    const code = this.codeCtrl.value.trim();
    if (!code || this.checking()) return;
    this.checking.set(true);
    this.rateLimitError.set('');
    try {
      const v = this.integrityForm.getRawValue();
      const res = await this.api.post<PublicStatementVerificationResult>(
        `/public/verify/${encodeURIComponent(code)}/check`,
        {
          hash: v.hash.trim() || undefined,
          reported_totals: {
            revenue_excl_deposit: v.revenue_excl_deposit ?? undefined,
            net_profit: v.net_profit ?? undefined,
          },
        },
      );
      this.result.set(res);
    } catch (err) {
      this.rateLimitError.set(
        err instanceof AppApiError ? err.message : 'Contrôle impossible.',
      );
    } finally {
      this.checking.set(false);
    }
  }

  async verifyUploadedPdf(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    const code = this.codeCtrl.value.trim();
    if (!file || !code || this.checking()) return;

    this.checking.set(true);
    this.rateLimitError.set('');
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Lecture PDF impossible'));
        reader.readAsDataURL(file);
      });
      const res = await this.api.post<PublicStatementVerificationResult>(
        `/public/verify/${encodeURIComponent(code)}/check`,
        {pdf_base64: base64},
      );
      this.result.set(res);
    } catch (err) {
      this.rateLimitError.set(
        err instanceof AppApiError ? err.message : 'Lecture ou vérification PDF impossible.',
      );
    } finally {
      this.checking.set(false);
      input.value = '';
    }
  }

  fcfa(v: number): string {
    return formatFCFA(v);
  }

  formatDateTime(iso: string | null): string {
    return formatDateTimeCI(iso);
  }
}
