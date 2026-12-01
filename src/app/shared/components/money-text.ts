import {ChangeDetectionStrategy, Component, computed, input} from '@angular/core';
import {formatFCFA} from '../../core/domain/format';

export type MoneyTone = 'default' | 'primary' | 'success' | 'warning' | 'danger' | 'muted';
export type MoneySize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

@Component({
  selector: 'app-money-text',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="font-mono tabular-nums whitespace-nowrap" [class]="classes()">
      {{ formatted() }}
    </span>
  `,
})
export class MoneyText {
  readonly amount = input.required<number | null | undefined>();
  readonly signed = input<boolean>(false);
  readonly tone = input<MoneyTone>('default');
  readonly size = input<MoneySize>('md');
  readonly bold = input<boolean>(false);

  readonly formatted = computed(() => {
    const val = Math.round(Number(this.amount() ?? 0));
    const base = formatFCFA(Math.abs(val));
    if (val < 0) return `-${base}`;
    if (this.signed() && val > 0) return `+${base}`;
    return base;
  });

  readonly classes = computed(() => {
    const toneClass: Record<MoneyTone, string> = {
      default: 'text-slate-900 dark:text-slate-100',
      primary: 'text-[#0B5FFF] dark:text-[#60A5FA]',
      success: 'text-[#16A34A] dark:text-[#4ADE80]',
      warning: 'text-[#D97706] dark:text-[#FBBF24]',
      danger: 'text-[#DC2626] dark:text-[#F87171]',
      muted: 'text-slate-500 dark:text-slate-400',
    };

    const sizeClass: Record<MoneySize, string> = {
      xs: 'text-xs',
      sm: 'text-sm',
      md: 'text-base',
      lg: 'text-lg sm:text-xl',
      xl: 'text-xl sm:text-2xl',
    };

    const weightClass = this.bold() ? 'font-bold' : 'font-semibold';
    return `${toneClass[this.tone()]} ${sizeClass[this.size()]} ${weightClass}`;
  });
}
