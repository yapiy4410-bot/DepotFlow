import {ChangeDetectionStrategy, Component, input, output} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';

@Component({
  selector: 'app-error-state',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      role="alert"
      class="rounded-xl border border-[#DC2626]/30 bg-[#DC2626]/5 dark:bg-[#DC2626]/10 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
    >
      <div class="flex items-start gap-3">
        <mat-icon class="text-[#DC2626] shrink-0 mt-0.5">error_outline</mat-icon>
        <div class="space-y-1">
          <h3 class="text-sm font-semibold text-slate-900 dark:text-slate-100">{{ title() }}</h3>
          <p class="text-sm text-slate-600 dark:text-slate-300">{{ message() }}</p>
        </div>
      </div>
      <button
        type="button"
        (click)="retry.emit()"
        class="inline-flex items-center justify-center gap-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100 text-sm font-medium px-4 py-2.5 min-h-[44px] transition-colors whitespace-nowrap shrink-0"
      >
        <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">refresh</mat-icon>
        <span>Réessayer</span>
      </button>
    </div>
  `,
})
export class ErrorState {
  readonly title = input<string>('Impossible de charger les données');
  readonly message = input.required<string>();
  readonly retry = output<void>();
}
