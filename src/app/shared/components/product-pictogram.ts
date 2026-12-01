import {ChangeDetectionStrategy, Component, input} from '@angular/core';
import {ProductCategory} from '../../core/domain/models';

@Component({
  selector: 'app-product-pictogram',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="flex items-center justify-center rounded-xl shrink-0"
      [class]="containerClass()"
      aria-hidden="true"
    >
      @switch (category()) {
        @case ('gas') {
          <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none">
            <rect x="6" y="6" width="12" height="15" rx="4" stroke="currentColor" stroke-width="1.8" />
            <path d="M9 6V4.5C9 3.67 9.67 3 10.5 3H13.5C14.33 3 15 3.67 15 4.5V6" stroke="currentColor" stroke-width="1.8" />
            <path d="M12 10.5C12 10.5 14.2 12.6 14.2 14.4C14.2 15.6 13.2 16.5 12 16.5C10.8 16.5 9.8 15.6 9.8 14.4C9.8 12.6 12 10.5 12 10.5Z" fill="currentColor" />
          </svg>
        }
        @case ('water') {
          <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none">
            <path
              d="M12 3.5C12 3.5 6.5 10.1 6.5 14.5C6.5 17.54 8.96 20 12 20C15.04 20 17.5 17.54 17.5 14.5C17.5 10.1 12 3.5 12 3.5Z"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linejoin="round"
            />
            <path d="M9.75 14.75C9.75 16 10.75 17 12 17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          </svg>
        }
        @default {
          <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="7.5" stroke="currentColor" stroke-width="1.8" />
            <path d="M9 12H15M12 9V15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          </svg>
        }
      }
    </div>
  `,
})
export class ProductPictogram {
  readonly category = input<ProductCategory>('gas');
  readonly size = input<'sm' | 'md'>('md');

  containerClass(): string {
    const dim = this.size() === 'sm' ? 'w-9 h-9' : 'w-11 h-11';
    switch (this.category()) {
      case 'gas':
        return `${dim} bg-[#FF7A1A]/12 text-[#D95B00] dark:text-[#FF9248]`;
      case 'water':
        return `${dim} bg-[#06B6D4]/12 text-[#0891B2] dark:text-[#22D3EE]`;
      default:
        return `${dim} bg-[#0B5FFF]/10 text-[#0B5FFF] dark:text-[#60A5FA]`;
    }
  }
}
