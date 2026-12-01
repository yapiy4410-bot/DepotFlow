import {Role} from './models';

export type Permission =
  | 'view_dashboard'
  | 'view_costs_profits'
  | 'create_sale'
  | 'cancel_sale'
  | 'apply_high_discount'
  | 'manage_products'
  | 'adjust_stock'
  | 'manage_customers'
  | 'collect_debt'
  | 'manage_deposits'
  | 'assign_deliveries'
  | 'update_own_delivery'
  | 'manage_drivers'
  | 'manage_restocks'
  | 'manage_expenses'
  | 'manage_cash'
  | 'view_reports'
  | 'export_reports'
  | 'import_data'
  | 'use_ai_assistant'
  | 'manage_settings'
  | 'manage_roles'
  | 'view_audit_log'
  | 'view_observability'
  | 'view_credit_details'
  | 'manage_certified_statements'
  | 'reset_demo';

const ALL_PERMISSIONS: Permission[] = [
  'view_dashboard',
  'view_costs_profits',
  'create_sale',
  'cancel_sale',
  'apply_high_discount',
  'manage_products',
  'adjust_stock',
  'manage_customers',
  'collect_debt',
  'manage_deposits',
  'assign_deliveries',
  'update_own_delivery',
  'manage_drivers',
  'manage_restocks',
  'manage_expenses',
  'manage_cash',
  'view_reports',
  'export_reports',
  'import_data',
  'use_ai_assistant',
  'manage_settings',
  'manage_roles',
  'view_audit_log',
  'view_observability',
  'view_credit_details',
  'manage_certified_statements',
  'reset_demo',
];

export const ROLE_PERMISSIONS: Record<Role, Set<Permission>> = {
  owner: new Set<Permission>(ALL_PERMISSIONS),
  manager: new Set<Permission>([
    'view_dashboard',
    'view_costs_profits',
    'create_sale',
    'cancel_sale',
    'apply_high_discount',
    'manage_products',
    'adjust_stock',
    'manage_customers',
    'collect_debt',
    'manage_deposits',
    'assign_deliveries',
    'update_own_delivery',
    'manage_drivers',
    'manage_restocks',
    'manage_expenses',
    'manage_cash',
    'view_reports',
    'export_reports',
    'import_data',
    'use_ai_assistant',
    'view_credit_details',
  ]),
  cashier: new Set<Permission>([
    'view_dashboard',
    'create_sale',
    'manage_customers',
    'collect_debt',
    'manage_deposits',
    'manage_cash',
  ]),
  driver: new Set<Permission>(['update_own_delivery']),
};

export function hasPermission(role: Role | null | undefined, permission: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role].has(permission);
}

export function getRoleLabelFR(role: Role): string {
  switch (role) {
    case 'owner':
      return 'Propriétaire';
    case 'manager':
      return 'Gérant';
    case 'cashier':
      return 'Caissier / Vendeur';
    case 'driver':
      return 'Livreur';
  }
}
