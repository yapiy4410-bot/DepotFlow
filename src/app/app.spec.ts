import {provideHttpClient, withFetch} from '@angular/common/http';
import {ErrorHandler} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter, Router} from '@angular/router';
import {App} from './app';
import {routes} from './app.routes';
import {AuthService} from './core/services/auth';
import {DepotFlowErrorHandler, GlobalErrorBoundaryService} from './core/services/error-handler';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter(routes),
        provideHttpClient(withFetch()),
        {provide: ErrorHandler, useClass: DepotFlowErrorHandler},
      ],
    }).compileComponents();
  });

  it('should render public and authenticated Phase 1 routes without DI errors', async () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    const router = TestBed.inject(Router);
    const auth = TestBed.inject(AuthService);
    const boundary = TestBed.inject(GlobalErrorBoundaryService);

    await router.navigateByUrl('/login');
    fixture.detectChanges();
    expect(app).toBeTruthy();
    expect(boundary.fatalError()).toBeNull();

    await router.navigateByUrl('/onboarding');
    fixture.detectChanges();
    expect(boundary.fatalError()).toBeNull();

    auth.setSession({
      token: 'test-token',
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      user: {
        email: 'owner@depotflow.ci',
        full_name: 'Kouamé Yao',
        role: 'owner',
        depot_id: 'depot-demo',
      },
      depot: {
        id: 'depot-demo',
        name: 'Dépôt Abengourou Centre',
        city: 'Abengourou',
        address: 'Quartier Commerce',
        phone: '+225 07 00 00 00 00',
        logo: null,
        currency: 'XOF',
        low_stock_default: 5,
        cash_variance_threshold: 2000,
        debt_overdue_days: 14,
        deposit_overdue_days: 30,
        owner_email: 'owner@depotflow.ci',
        language: 'fr',
        is_deleted: false,
        deleted_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    });

    for (const path of [
      '/dashboard',
      '/products',
      '/stock',
      '/new-sale',
      '/sales',
      '/deposits',
      '/customers',
      '/cash',
      '/deliveries',
      '/drivers',
      '/restocks',
      '/expenses',
      '/reports',
      '/assistant',
      '/notifications',
      '/activity-log',
    ]) {
      await router.navigateByUrl(path);
      fixture.detectChanges();
      expect(boundary.fatalError()).toBeNull();
    }

    // Manager must be denied /activity-log (owner-only audit log)
    auth.setSession({
      token: 'test-manager-token',
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      user: {
        email: 'gerant@depotflow.ci',
        full_name: 'Adjoua Konan',
        role: 'manager',
        depot_id: 'depot-demo',
      },
      depot: {
        id: 'depot-demo',
        name: 'Dépôt Abengourou Centre',
        city: 'Abengourou',
        address: 'Quartier Commerce',
        phone: '+225 07 00 00 00 00',
        logo: null,
        currency: 'XOF',
        low_stock_default: 5,
        cash_variance_threshold: 2000,
        debt_overdue_days: 14,
        deposit_overdue_days: 30,
        owner_email: 'owner@depotflow.ci',
        language: 'fr',
        is_deleted: false,
        deleted_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    });
    await router.navigateByUrl('/dashboard');
    await router.navigateByUrl('/activity-log');
    fixture.detectChanges();
    expect(auth.can('view_audit_log')).toBe(false);
    expect(router.url).toBe('/dashboard');
    expect(boundary.fatalError()).toBeNull();

    auth.setSession({
      token: 'test-driver-token',
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      user: {
        email: 'livreur@depotflow.ci',
        full_name: 'Bamba Ibrahim',
        role: 'driver',
        depot_id: 'depot-demo',
      },
      depot: {
        id: 'depot-demo',
        name: 'Dépôt Abengourou Centre',
        city: 'Abengourou',
        address: 'Quartier Commerce',
        phone: '+225 07 00 00 00 00',
        logo: null,
        currency: 'XOF',
        low_stock_default: 5,
        cash_variance_threshold: 2000,
        debt_overdue_days: 14,
        deposit_overdue_days: 30,
        owner_email: 'owner@depotflow.ci',
        language: 'fr',
        is_deleted: false,
        deleted_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    });
    await router.navigateByUrl('/deliveries');
    fixture.detectChanges();
    expect(boundary.fatalError()).toBeNull();
  });

  it('should map dynamic chunk load failures to a clear French message when reload already attempted', () => {
    const handler = TestBed.inject(ErrorHandler);
    const boundary = TestBed.inject(GlobalErrorBoundaryService);
    window.sessionStorage.setItem('depotflow_chunk_reload_at', String(Date.now()));

    handler.handleError(new Error('Failed to fetch dynamically imported module: /chunk-OLD.js'));

    const err = boundary.fatalError();
    expect(err).not.toBeNull();
    expect(err?.message).toContain('mise à jour de l\'application');
    window.sessionStorage.removeItem('depotflow_chunk_reload_at');
  });
});
