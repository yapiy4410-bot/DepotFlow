import {ChangeDetectionStrategy, Component, computed, input} from '@angular/core';

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

@Component({
  selector: 'app-status-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span
      class="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap"
      [class]="classes()"
    >
      {{ label() }}
    </span>
  `,
})
export class StatusBadge {
  readonly label = input.required<string>();
  readonly tone = input<StatusTone>('neutral');

  readonly classes = computed(() => {
    switch (this.tone()) {
      case 'success':
        return 'bg-[#16A34A]/12 text-[#15803D] dark:text-[#4ADE80]';
      case 'warning':
        return 'bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FBBF24]';
      case 'danger':
        return 'bg-[#DC2626]/12 text-[#B91C1C] dark:text-[#F87171]';
      case 'info':
        return 'bg-[#0B5FFF]/10 text-[#0B5FFF] dark:text-[#60A5FA]';
      default:
        return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
    }
  });
}
