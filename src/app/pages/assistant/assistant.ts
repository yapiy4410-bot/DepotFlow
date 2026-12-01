import {ChangeDetectionStrategy, Component, OnInit, inject, signal} from '@angular/core';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {formatDateTimeCI} from '../../core/domain/format';
import {AIReport} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';
import {ToastService} from '../../core/services/toast';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatusBadge} from '../../shared/components/status-badge';

interface QaEntry {
  id: string;
  question: string;
  asked_at: string;
  summary: string;
  insights: string[];
  recommendations: string[];
}

@Component({
  selector: 'app-assistant-page',
  imports: [ReactiveFormsModule, MatIconModule, SkeletonLoader, ErrorState, EmptyState, StatusBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-6">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Assistant IA de gestion
          </h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            Analyse des ventes, prévision de rupture, risque crédit et anomalies
          </p>
        </div>
        <button
          type="button"
          [disabled]="generating()"
          (click)="generateReport()"
          class="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white text-sm font-semibold px-4 py-2.5 min-h-[44px] disabled:opacity-50"
        >
          <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">auto_awesome</mat-icon>
          <span>{{ generating() ? 'Analyse en cours...' : 'Générer une analyse complète' }}</span>
        </button>
      </div>

      <!-- Grounded Data Notice -->
      <div class="rounded-xl border border-[#0B5FFF]/20 bg-[#0B5FFF]/5 dark:bg-[#0B5FFF]/10 px-4 py-2.5 flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-200">
        <mat-icon class="!text-[18px] !w-[18px] !h-[18px] text-[#0B5FFF] shrink-0">verified_user</mat-icon>
        <span>
          Données agrégées uniquement (aucune coordonnée personnelle client exposée) — l'assistant ne cite que des chiffres exacts issus de vos ventes, stocks, caisses, dépenses et livraisons.
        </span>
      </div>

      <!-- Natural Language Question Input -->
      <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <label for="assistant-question-input" class="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Poser une question sur votre dépôt
          </label>
          @if (qaHistory().length > 0) {
            <button
              type="button"
              (click)="clearHistory()"
              class="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white"
            >
              Effacer l'historique ({{ qaHistory().length }})
            </button>
          }
        </div>
        <div class="flex flex-col sm:flex-row gap-2">
          <input
            id="assistant-question-input"
            type="text"
            [formControl]="questionCtrl"
            (keydown.enter)="askQuestion()"
            placeholder="Ex. Combien ai-je gagné cette semaine sur le gaz 12,5 kg ?"
            class="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 min-h-[44px] text-sm"
          />
          <button
            type="button"
            [disabled]="asking() || questionCtrl.value.trim().length < 3"
            (click)="askQuestion()"
            class="inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold px-5 py-2.5 min-h-[44px] text-sm disabled:opacity-45"
          >
            <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">send</mat-icon>
            <span>{{ asking() ? 'Analyse...' : 'Demander' }}</span>
          </button>
        </div>

        <div class="flex flex-wrap gap-1.5 pt-1">
          @for (prompt of suggestedQuestions; track prompt) {
            <button
              type="button"
              (click)="usePrompt(prompt)"
              class="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 text-left"
            >
              {{ prompt }}
            </button>
          }
        </div>

        @if (askError()) {
          <app-error-state title="Réponse IA indisponible" [message]="askError()" (retry)="askQuestion()" />
        }

        @if (qaHistory().length > 0) {
          <div class="space-y-3 pt-2">
            @for (qa of qaHistory(); track qa.id) {
              <div class="rounded-xl border border-[#0B5FFF]/25 bg-[#0B5FFF]/5 dark:bg-[#0B5FFF]/10 p-4 space-y-2.5">
                <div class="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span class="font-semibold text-[#0B5FFF]">Q : {{ qa.question }}</span>
                  <span>{{ formatDateTime(qa.asked_at) }}</span>
                </div>
                <div class="text-sm font-semibold text-slate-900 dark:text-white">{{ qa.summary }}</div>
                @if (qa.insights.length > 0) {
                  <ul class="list-disc pl-5 space-y-1 text-xs text-slate-700 dark:text-slate-300">
                    @for (ins of qa.insights; track ins) {
                      <li>{{ ins }}</li>
                    }
                  </ul>
                }
                @if (qa.recommendations.length > 0) {
                  <div class="border-t border-[#0B5FFF]/20 pt-2 space-y-1">
                    <div class="text-xs font-semibold text-[#0B5FFF]">Recommandations</div>
                    @for (rec of qa.recommendations; track rec) {
                      <div class="text-xs text-slate-700 dark:text-slate-200">• {{ rec }}</div>
                    }
                  </div>
                }
              </div>
            }
          </div>
        }
      </div>

      @if (generateError()) {
        <app-error-state
          title="Génération du rapport impossible"
          [message]="generateError()"
          (retry)="generateReport()"
        />
      }

      <!-- Saved Structured AI Reports -->
      <div class="space-y-3">
        <h2 class="text-base font-semibold">Rapports d'analyse générés</h2>
        @if (loading()) {
          <app-skeleton-loader mode="list" [count]="3" />
        } @else if (errorMsg()) {
          <app-error-state [message]="errorMsg()" (retry)="loadReports()" />
        } @else if (reports().length === 0) {
          <app-empty-state
            icon="insights"
            title="Aucune analyse IA générée"
            description="Cliquez sur « Générer une analyse complète » pour obtenir les prévisions de rupture, les risques de crédit et les anomalies."
            actionLabel="Générer une analyse"
            (action)="generateReport()"
          />
        } @else {
          @for (rep of reports(); track rep.id) {
            <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div class="flex items-start justify-between gap-2">
                <div>
                  <div class="text-xs text-slate-500">Généré le {{ formatDateTime(rep.created_at) }} · {{ rep.generated_by }}</div>
                  <p class="text-sm font-semibold text-slate-900 dark:text-white mt-1">{{ rep.summary }}</p>
                </div>
              </div>

              @if (rep.insights.length > 0) {
                <div class="space-y-1.5">
                  <div class="text-xs font-semibold text-slate-500">Constats clés</div>
                  <ul class="list-disc pl-5 space-y-1 text-sm text-slate-700 dark:text-slate-300">
                    @for (ins of rep.insights; track ins) {
                      <li>{{ ins }}</li>
                    }
                  </ul>
                </div>
              }

              @if (rep.recommendations.length > 0) {
                <div class="space-y-2 border-t border-slate-100 dark:border-slate-800 pt-3">
                  <div class="text-xs font-semibold text-slate-500">Recommandations priorisées</div>
                  <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    @for (rec of rep.recommendations; track rec.title) {
                      <div class="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                        <div class="flex items-center justify-between gap-2">
                          <span class="text-xs font-bold text-slate-900 dark:text-white">{{ rec.title }}</span>
                          <app-status-badge
                            [label]="'Priorité ' + rec.priority"
                            [tone]="rec.priority === 'haute' ? 'danger' : rec.priority === 'moyenne' ? 'warning' : 'info'"
                          />
                        </div>
                        <p class="text-xs text-slate-600 dark:text-slate-300">{{ rec.detail }}</p>
                      </div>
                    }
                  </div>
                </div>
              }
            </div>
          }
        }
      </div>
    </div>
  `,
})
export class AssistantPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);

  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly generating = signal(false);
  readonly generateError = signal('');
  readonly asking = signal(false);
  readonly askError = signal('');
  readonly reports = signal<AIReport[]>([]);
  readonly qaHistory = signal<QaEntry[]>([]);

  readonly questionCtrl = new FormControl('', {nonNullable: true});

  readonly suggestedQuestions = [
    'Combien ai-je gagné cette semaine sur le gaz 12,5 kg ?',
    'Quels produits risquent une rupture et combien commander ?',
    'Quels clients à crédit relancer en priorité ?',
    'Y a-t-il des anomalies sur la caisse ou les pertes ?',
  ];

  ngOnInit(): void {
    void this.loadReports();
  }

  async loadReports(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const res = await this.api.get<{items: AIReport[]}>('/ai/reports');
      this.reports.set(res.items);
    } catch (err) {
      this.errorMsg.set(
        err instanceof AppApiError ? err.message : 'Erreur lors du chargement des analyses.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  async generateReport(): Promise<void> {
    if (this.generating()) return;
    this.generating.set(true);
    this.generateError.set('');
    try {
      const rep = await this.api.post<AIReport>('/ai/report', {});
      this.reports.update((list) => [rep, ...list]);
      this.toast.success('Analyse IA générée');
    } catch (err) {
      const msg = err instanceof AppApiError ? err.message : 'Erreur Gemini API.';
      this.generateError.set(msg);
      this.toast.error('Analyse impossible', msg);
    } finally {
      this.generating.set(false);
    }
  }

  usePrompt(q: string): void {
    this.questionCtrl.setValue(q);
    void this.askQuestion();
  }

  clearHistory(): void {
    this.qaHistory.set([]);
    this.askError.set('');
  }

  async askQuestion(): Promise<void> {
    const q = this.questionCtrl.value.trim();
    if (q.length < 3 || this.asking()) return;
    this.asking.set(true);
    this.askError.set('');
    try {
      const res = await this.api.post<{
        summary: string;
        insights: string[];
        recommendations: string[];
      }>('/ai/ask', {question: q});
      const entry: QaEntry = {
        id: `qa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        question: q,
        asked_at: new Date().toISOString(),
        summary: res.summary,
        insights: res.insights ?? [],
        recommendations: res.recommendations ?? [],
      };
      this.qaHistory.update((list) => [entry, ...list]);
      this.questionCtrl.setValue('');
    } catch (err) {
      this.askError.set(
        err instanceof AppApiError ? err.message : "Impossible d'obtenir une réponse de l'assistant.",
      );
    } finally {
      this.asking.set(false);
    }
  }

  formatDateTime(iso: string): string {
    return formatDateTimeCI(iso);
  }
}
