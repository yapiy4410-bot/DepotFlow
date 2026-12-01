import {ChangeDetectionStrategy, Component, input} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';

@Component({
  selector: 'app-stat-card',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col justify-between gap-2">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
          {{ label() }}
        </span>
        @if (icon()) {
          <mat-icon class="!text-[18px] !w-[18px] !h-[18px] text-slate-400 dark:text-slate-500 shrink-0">{{ icon() }}</mat-icon>
        }
      </div>
      <div class="text-lg sm:text-xl lg:text-2xl font-bold tracking-tight font-mono tabular-nums break-words" [class]="valueClass()">
        {{ value() }}
      </div>
      @if (subtext()) {
        <div class="text-xs text-slate-500 dark:text-slate-400 truncate">
          {{ subtext() }}
        </div>
      }
    </div>
  `,
})
export class StatCard {
  readonly label = input.required<string>();
  readonly value = input.required<string>();
  readonly subtext = input<string>('');
  readonly icon = input<string>('');
  readonly valueClass = input<string>('text-slate-900 dark:text-slate-50');
}
