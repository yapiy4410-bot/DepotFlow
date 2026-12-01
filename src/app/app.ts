import {ChangeDetectionStrategy, Component, inject} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {RouterOutlet} from '@angular/router';
import {GlobalErrorBoundaryService} from './core/services/error-handler';
import {PwaService} from './core/services/pwa';
import {ThemeService} from './core/services/theme';
import {ToastContainer} from './shared/components/toast-container';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-root',
  imports: [RouterOutlet, ToastContainer, MatIconModule],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  readonly boundary = inject(GlobalErrorBoundaryService);
  readonly pwa = inject(PwaService);
  // Eagerly initialize theme service
  private readonly _theme = inject(ThemeService);

  reloadPage(): void {
    this.boundary.clear();
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  }
}
