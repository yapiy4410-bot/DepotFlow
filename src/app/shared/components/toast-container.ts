import {ChangeDetectionStrategy, Component, inject} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {ToastService} from '../../core/services/toast';

@Component({
  selector: 'app-toast-container',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="fixed top-4 right-4 z-[60] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none"
      aria-live="polite"
    >
      @for (toast of toastService.toasts(); track toast.id) {
        <div
          class="pointer-events-auto rounded-xl border p-3.5 shadow-lg bg-white dark:bg-slate-900 flex items-start gap-3 transition-all"
          [class]="borderClass(toast.kind)"
        >
          <mat-icon class="shrink-0 mt-0.5 !text-[20px] !w-[20px] !h-[20px]" [class]="iconClass(toast.kind)">
            {{ iconName(toast.kind) }}
          </mat-icon>
          <div class="flex-1 min-w-0">
            <div class="text-sm font-semibold text-slate-900 dark:text-slate-100">{{ toast.title }}</div>
            @if (toast.message) {
              <div class="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{{ toast.message }}</div>
            }
          </div>
          <button
            type="button"
            (click)="toastService.dismiss(toast.id)"
            aria-label="Fermer la notification"
            class="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg"
          >
            <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">close</mat-icon>
          </button>
        </div>
      }
    </div>
  `,
})
export class ToastContainer {
  readonly toastService = inject(ToastService);

  borderClass(kind: string): string {
    switch (kind) {
      case 'success':
        return 'border-[#16A34A]/40';
      case 'error':
        return 'border-[#DC2626]/40';
      case 'warning':
        return 'border-[#F59E0B]/40';
      default:
        return 'border-slate-200 dark:border-slate-800';
    }
  }

  iconClass(kind: string): string {
    switch (kind) {
      case 'success':
        return 'text-[#16A34A]';
      case 'error':
        return 'text-[#DC2626]';
      case 'warning':
        return 'text-[#F59E0B]';
      default:
        return 'text-[#0B5FFF]';
    }
  }

  iconName(kind: string): string {
    switch (kind) {
      case 'success':
        return 'check_circle';
      case 'error':
        return 'error';
      case 'warning':
        return 'warning';
      default:
        return 'info';
    }
  }
}
