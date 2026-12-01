import {ChangeDetectionStrategy, Component, input, output} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';

@Component({
  selector: 'app-empty-state',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/60 p-8 text-center flex flex-col items-center justify-center gap-3">
      <div class="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 dark:text-slate-400">
        <mat-icon>{{ icon() }}</mat-icon>
      </div>
      <div class="space-y-1 max-w-md">
        <h3 class="text-base font-semibold text-slate-900 dark:text-slate-100">{{ title() }}</h3>
        <p class="text-sm text-slate-500 dark:text-slate-400">{{ description() }}</p>
      </div>
      @if (actionLabel()) {
        <button
          type="button"
          (click)="action.emit()"
          class="mt-1 inline-flex items-center gap-2 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white text-sm font-medium px-4 py-2.5 min-h-[44px] transition-colors whitespace-nowrap"
        >
          <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">add</mat-icon>
          <span>{{ actionLabel() }}</span>
        </button>
      }
    </div>
  `,
})
export class EmptyState {
  readonly icon = input<string>('inbox');
  readonly title = input.required<string>();
  readonly description = input.required<string>();
  readonly actionLabel = input<string>('');
  readonly action = output<void>();
}
