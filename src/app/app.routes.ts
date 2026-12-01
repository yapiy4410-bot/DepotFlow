import {Routes} from '@angular/router';
import {authGuard, permissionGuard} from './core/guards/auth.guard';
import {Shell} from './layout/shell';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () => import('./pages/login/login').then((m) => m.LoginPage),
  },
  {
    path: 'onboarding',
    loadComponent: () => import('./pages/onboarding/onboarding').then((m) => m.OnboardingPage),
  },
  {
    path: 'verify',
    loadComponent: () =>
      import('./pages/verify-statement/verify-statement').then((m) => m.VerifyStatementPage),
  },
  {
    path: 'verify/:code',
    loadComponent: () =>
      import('./pages/verify-statement/verify-statement').then((m) => m.VerifyStatementPage),
  },
  {
    path: '',
    component: Shell,
    canActivate: [authGuard],
    children: [
      {
        path: '',
        pathMatch: 'full',
        redirectTo: 'dashboard',
      },
      {
        path: 'dashboard',
        canActivate: [permissionGuard('view_dashboard')],
        loadComponent: () => import('./pages/dashboard/dashboard').then((m) => m.DashboardPage),
      },
      {
        path: 'new-sale',
        canActivate: [permissionGuard('create_sale')],
        loadComponent: () => import('./pages/new-sale/new-sale').then((m) => m.NewSalePage),
      },
      {
        path: 'sales',
        canActivate: [permissionGuard('create_sale')],
        loadComponent: () => import('./pages/sales/sales').then((m) => m.SalesPage),
      },
      {
        path: 'stock',
        canActivate: [permissionGuard('view_dashboard')],
        loadComponent: () => import('./pages/stock/stock').then((m) => m.StockPage),
      },
      {
        path: 'products',
        canActivate: [permissionGuard('manage_products')],
        loadComponent: () => import('./pages/products/products').then((m) => m.ProductsPage),
      },
      {
        path: 'deposits',
        canActivate: [permissionGuard('manage_deposits')],
        loadComponent: () => import('./pages/deposits/deposits').then((m) => m.DepositsPage),
      },
      {
        path: 'customers',
        canActivate: [permissionGuard('manage_customers')],
        loadComponent: () => import('./pages/customers/customers').then((m) => m.CustomersPage),
      },
      {
        path: 'deliveries',
        loadComponent: () => import('./pages/deliveries/deliveries').then((m) => m.DeliveriesPage),
      },
      {
        path: 'drivers',
        canActivate: [permissionGuard('assign_deliveries')],
        loadComponent: () => import('./pages/drivers/drivers').then((m) => m.DriversPage),
      },
      {
        path: 'restocks',
        canActivate: [permissionGuard('manage_restocks')],
        loadComponent: () => import('./pages/restocks/restocks').then((m) => m.RestocksPage),
      },
      {
        path: 'suggested-orders',
        canActivate: [permissionGuard('manage_restocks')],
        loadComponent: () =>
          import('./pages/suggested-orders/suggested-orders').then((m) => m.SuggestedOrdersPage),
      },
      {
        path: 'expenses',
        canActivate: [permissionGuard('manage_expenses')],
        loadComponent: () => import('./pages/expenses/expenses').then((m) => m.ExpensesPage),
      },
      {
        path: 'cash',
        canActivate: [permissionGuard('manage_cash')],
        loadComponent: () => import('./pages/cash/cash').then((m) => m.CashPage),
      },
      {
        path: 'reports',
        canActivate: [permissionGuard('view_reports')],
        loadComponent: () => import('./pages/reports/reports').then((m) => m.ReportsPage),
      },
      {
        path: 'certified-statements',
        canActivate: [permissionGuard('manage_certified_statements')],
        loadComponent: () =>
          import('./pages/certified-statements/certified-statements').then(
            (m) => m.CertifiedStatementsPage,
          ),
      },
      {
        path: 'assistant',
        canActivate: [permissionGuard('use_ai_assistant')],
        loadComponent: () => import('./pages/assistant/assistant').then((m) => m.AssistantPage),
      },
      {
        path: 'notifications',
        loadComponent: () =>
          import('./pages/notifications/notifications').then((m) => m.NotificationsPage),
      },
      {
        path: 'activity-log',
        canActivate: [permissionGuard('view_audit_log')],
        loadComponent: () =>
          import('./pages/activity-log/activity-log').then((m) => m.ActivityLogPage),
      },
      {
        path: 'system-health',
        canActivate: [permissionGuard('view_observability')],
        loadComponent: () =>
          import('./pages/system-health/system-health').then((m) => m.SystemHealthPage),
      },
      {
        path: 'backups',
        canActivate: [permissionGuard('view_observability')],
        loadComponent: () => import('./pages/backups/backups').then((m) => m.BackupsPage),
      },
      {
        path: 'usage',
        canActivate: [permissionGuard('view_observability')],
        loadComponent: () => import('./pages/usage/usage').then((m) => m.UsagePage),
      },
      {
        path: 'settings',
        canActivate: [permissionGuard('manage_settings')],
        loadComponent: () => import('./pages/settings/settings').then((m) => m.SettingsPage),
      },
    ],
  },
  {
    path: '**',
    redirectTo: 'dashboard',
  },
];
