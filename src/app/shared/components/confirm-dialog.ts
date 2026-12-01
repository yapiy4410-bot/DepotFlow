import {ChangeDetectionStrategy, Component, input, output} from '@angular/core';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';

@Component({
  selector: 'app-confirm-dialog',
  imports: [MatIconModule, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (open()) {
      <div
        class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
        role="dialog"
        aria-modal="true"
        [attr.aria-label]="title()"
      >
        <div class="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4">
          <div class="flex items-start gap-3">
            <div
              class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
              [class]="danger() ? 'bg-[#DC2626]/12 text-[#DC2626]' : 'bg-[#0B5FFF]/12 text-[#0B5FFF]'"
            >
              <mat-icon>{{ danger() ? 'warning_amber' : 'help_outline' }}</mat-icon>
            </div>
            <div class="space-y-1">
              <h3 class="text-base font-semibold text-slate-900 dark:text-slate-100">{{ title() }}</h3>
              <p class="text-sm text-slate-600 dark:text-slate-300">{{ message() }}</p>
            </div>
          </div>

          @if (requireReason()) {
            <div class="space-y-1.5">
              <label for="confirm-reason-input" class="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {{ reasonLabel() }}
              </label>
              <input
                id="confirm-reason-input"
                type="text"
                [formControl]="reasonCtrl"
                [placeholder]="reasonPlaceholder()"
                class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 min-h-[44px] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0B5FFF]"
              />
            </div>
          }

          <div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
            <button
              type="button"
              (click)="onCancel()"
              class="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 px-4 py-2.5 min-h-[44px] text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Annuler
            </button>
            <button
              type="button"
              [disabled]="busy() || (requireReason() && reasonCtrl.value.trim().length < 3)"
              (click)="onConfirm()"
              class="rounded-xl px-4 py-2.5 min-h-[44px] text-sm font-semibold text-white transition-colors disabled:opacity-50"
              [class]="danger() ? 'bg-[#DC2626] hover:bg-[#B91C1C]' : 'bg-[#0B5FFF] hover:bg-[#094ED4]'"
            >
              {{ busy() ? 'Traitement...' : confirmLabel() }}
            </button>
          </div>
        </div>
      </div>
    }
  `,
})
export class ConfirmDialog {
  readonly open = input<boolean>(false);
  readonly title = input<string>('Confirmer l\'action');
  readonly message = input<string>('Êtes-vous sûr de vouloir continuer ?');
  readonly confirmLabel = input<string>('Confirmer');
  readonly danger = input<boolean>(true);
  readonly requireReason = input<boolean>(false);
  readonly reasonLabel = input<string>('Motif obligatoire');
  readonly reasonPlaceholder = input<string>('Ex. erreur de saisie, client absent...');
  readonly busy = input<boolean>(false);

  readonly cancelled = output<void>();
  readonly confirmed = output<string>();

  readonly reasonCtrl = new FormControl('', {nonNullable: true});

  onCancel(): void {
    this.reasonCtrl.setValue('');
    this.cancelled.emit();
  }

  onConfirm(): void {
    const val = this.reasonCtrl.value.trim();
    this.reasonCtrl.setValue('');
    this.confirmed.emit(val);
  }
}
