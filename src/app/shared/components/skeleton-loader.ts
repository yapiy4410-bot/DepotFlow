import {ChangeDetectionStrategy, Component, input} from '@angular/core';

@Component({
  selector: 'app-skeleton-loader',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (mode() === 'cards') {
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4" aria-busy="true" aria-label="Chargement en cours">
        @for (i of items(); track i) {
          <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 animate-pulse">
            <div class="h-3 w-24 rounded bg-slate-200 dark:bg-slate-800"></div>
            <div class="h-7 w-32 rounded bg-slate-200 dark:bg-slate-800"></div>
            <div class="h-3 w-20 rounded bg-slate-100 dark:bg-slate-800/70"></div>
          </div>
        }
      </div>
    } @else {
      <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 animate-pulse" aria-busy="true" aria-label="Chargement en cours">
        @for (i of items(); track i) {
          <div class="p-4 flex items-center justify-between gap-4">
            <div class="flex items-center gap-3 flex-1">
              <div class="w-10 h-10 rounded-xl bg-slate-200 dark:bg-slate-800 shrink-0"></div>
              <div class="space-y-2 flex-1 max-w-xs">
                <div class="h-3.5 w-3/4 rounded bg-slate-200 dark:bg-slate-800"></div>
                <div class="h-3 w-1/2 rounded bg-slate-100 dark:bg-slate-800/70"></div>
              </div>
            </div>
            <div class="h-4 w-20 rounded bg-slate-200 dark:bg-slate-800"></div>
          </div>
        }
      </div>
    }
  `,
})
export class SkeletonLoader {
  readonly mode = input<'cards' | 'list'>('list');
  readonly count = input<number>(4);

  items(): number[] {
    return Array.from({length: this.count()}, (_, i) => i);
  }
}
