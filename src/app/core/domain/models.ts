export type Role = 'owner' | 'manager' | 'cashier' | 'driver';

export type ProductCategory = 'gas' | 'water' | 'accessory';

export type StockMovementType =
  | 'purchase_in'
  | 'sale_out'
  | 'empty_in'
  | 'empty_out'
  | 'adjustment'
  | 'loss'
  | 'cancel_reversal'
  | 'restock_send';

export type StockState = 'full' | 'empty';

export type CustomerType = 'individual' | 'restaurant' | 'business';

export type SaleChannel = 'counter' | 'delivery';

export type PaymentStatus = 'paid' | 'partial' | 'unpaid';

export type SaleStatus = 'completed' | 'cancelled';

export type PaymentMethod = 'cash' | 'mobile_money' | 'bank' | 'other';

export type MobileProvider = 'orange' | 'mtn' | 'moov' | 'wave';

export type PaymentType = 'sale_payment' | 'debt_payment' | 'deposit_refund';

export type DepositStatus = 'held' | 'returned' | 'refunded';

export type DeliveryStatus =
  | 'pending'
  | 'assigned'
  | 'in_transit'
  | 'delivered'
  | 'failed'
  | 'cancelled';

export type CommissionType = 'fixed' | 'percent';

export type RestockStatus = 'ordered' | 'received' | 'cancelled';

export type ExpenseCategory =
  | 'loyer'
  | 'transport'
  | 'salaire'
  | 'électricité'
  | 'carburant'
  | 'entretien'
  | 'autre';

export type CashSessionStatus = 'open' | 'closed';

export type NotificationType =
  | 'low_stock'
  | 'out_of_stock'
  | 'debt_limit'
  | 'debt_overdue'
  | 'cash_variance'
  | 'delivery_late'
  | 'delivery_failed'
  | 'sale_cancelled'
  | 'deposit_overdue'
  | 'weekly_backup'
  | 'backup_completed'
  | 'backup_restore_failed'
  | 'error_spike';

export interface BaseEntity {
  id: string;
  depot_id: string;
  is_deleted: boolean;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Depot {
  id: string;
  name: string;
  city: string;
  address: string;
  phone: string;
  logo: string | null;
  currency: 'XOF';
  low_stock_default: number;
  cash_variance_threshold: number;
  debt_overdue_days: number;
  deposit_overdue_days: number;
  owner_email: string;
  language: 'fr';
  last_weekly_backup_at?: string | null;
  is_deleted: boolean;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BackupRecord extends BaseEntity {
  week_key: string;
  owner_email: string;
  triggered_by: 'scheduled' | 'manual';
  counts: {
    products: number;
    customers: number;
    sales: number;
    deposits_held: number;
    expenses: number;
  };
  weekly_revenue_fcfa: number;
  weekly_net_profit_fcfa: number;
}

export interface Membership extends BaseEntity {
  user_email: string;
  full_name: string;
  role: Role;
  is_active: boolean;
  preferred_language?: 'fr';
}

export interface Product extends BaseEntity {
  name: string;
  category: ProductCategory;
  brand: string;
  size: string;
  sale_price: number;
  cost_price: number;
  deposit_amount: number;
  is_returnable: boolean;
  qty_full: number;
  qty_empty: number;
  low_stock_threshold: number;
  is_favorite: boolean;
  is_active: boolean;
  image: string | null;
  accounting_code?: string;
}

export interface StockMovement extends BaseEntity {
  product_id: string;
  product_name?: string;
  type: StockMovementType;
  state: StockState;
  quantity: number;
  unit_cost: number;
  reference_type: string;
  reference_id: string;
  reason: string;
  performed_by: string;
  date: string;
}

export interface Customer extends BaseEntity {
  name: string;
  phone: string;
  type: CustomerType;
  address: string;
  neighborhood: string;
  credit_limit: number;
  balance_due: number;
  deposits_held: number;
  is_blocked: boolean;
  notes: string;
  gps_lat?: number | null;
  gps_lng?: number | null;
  credit_score?: CreditScore;
}

export interface Supplier extends BaseEntity {
  name: string;
  phone: string;
  balance_owed: number;
}

export interface SaleItem {
  id: string;
  depot_id: string;
  sale_id: string;
  product_id: string;
  product_name?: string;
  quantity: number;
  unit_price: number;
  unit_cost: number;
  empties_returned: number;
  deposits_charged: number;
  line_total: number;
  is_deleted: boolean;
  deleted_at: string | null;
}

export interface Sale extends BaseEntity {
  number: string;
  client_uuid: string;
  date: string;
  customer_id: string | null;
  customer_name?: string | null;
  channel: SaleChannel;
  subtotal: number;
  discount: number;
  deposit_total: number;
  total_due: number;
  paid_amount: number;
  payment_status: PaymentStatus;
  cogs: number;
  gross_margin: number;
  status: SaleStatus;
  cancel_reason: string | null;
  cashier_email: string;
  cash_session_id: string | null;
  items?: SaleItem[];
  accounting_code?: string;
}

export interface Payment extends BaseEntity {
  sale_id: string | null;
  customer_id: string | null;
  amount: number;
  method: PaymentMethod;
  mobile_provider: MobileProvider | null;
  reference: string;
  type: PaymentType;
  received_by: string;
  date: string;
}

export interface DepositRecord extends BaseEntity {
  customer_id: string | null;
  customer_name?: string;
  product_id: string;
  product_name?: string;
  quantity: number;
  amount: number;
  status: DepositStatus;
  sale_id: string | null;
  returned_at?: string | null;
}

export interface Driver extends BaseEntity {
  name: string;
  phone: string;
  vehicle: string;
  commission_type: CommissionType;
  commission_value: number;
  user_email: string;
  is_active: boolean;
}

export interface Delivery extends BaseEntity {
  sale_id: string;
  sale_number?: string;
  sale_total?: number;
  sale_paid?: number;
  customer_id: string | null;
  customer_name?: string;
  customer_phone?: string;
  driver_id: string | null;
  driver_name?: string;
  address: string;
  status: DeliveryStatus;
  fee: number;
  driver_commission: number;
  assigned_at: string | null;
  delivered_at: string | null;
  failure_reason: string | null;
  cash_collected: number;
  notes: string;
  gps_lat?: number | null;
  gps_lng?: number | null;
}

export interface RestockItem {
  product_id: string;
  product_name?: string;
  qty_full_received: number;
  qty_empty_sent: number;
  unit_cost: number;
}

export interface Restock extends BaseEntity {
  supplier_id: string;
  supplier_name?: string;
  date: string;
  items: RestockItem[];
  total_cost: number;
  paid_amount: number;
  status: RestockStatus;
  received_at?: string | null;
}

export interface Expense extends BaseEntity {
  category: ExpenseCategory;
  amount: number;
  date: string;
  method: PaymentMethod;
  note: string;
  receipt_url: string | null;
  recorded_by: string;
  accounting_code?: string;
}

export interface CashSession extends BaseEntity {
  opened_by: string;
  opened_at: string;
  opening_float: number;
  expected_cash: number;
  counted_cash: number | null;
  variance: number | null;
  status: CashSessionStatus;
  closed_by: string | null;
  closed_at: string | null;
  note: string;
}

export interface AppNotification extends BaseEntity {
  user_email: string;
  type: NotificationType;
  title: string;
  message: string;
  link: string;
  is_read: boolean;
}

export interface AuditLog extends BaseEntity {
  user_email: string;
  action: string;
  entity: string;
  entity_id: string;
  before: unknown;
  after: unknown;
  device: string;
  date: string;
}

export interface AIReport extends BaseEntity {
  period_start: string;
  period_end: string;
  summary: string;
  insights: string[];
  recommendations: {
    priority: 'haute' | 'moyenne' | 'basse';
    title: string;
    detail: string;
  }[];
  generated_by: string;
}

export interface AuthSession {
  token: string;
  expires_at: string;
  user: {
    email: string;
    full_name: string;
    role: Role;
    depot_id: string;
  };
  depot: Depot;
}

export interface DashboardStats {
  today_sales_total: number;
  today_sales_count: number;
  today_cash_collected: number;
  today_estimated_profit: number | null;
  today_profit_breakdown?: {
    gross_margin: number;
    expenses: number;
    commissions: number;
    losses: number;
    net_profit: number;
  } | null;
  total_customer_debt: number;
  debtors_count: number;
  total_deposits_held: number;
  low_stock_products: Product[];
  open_cash_session: CashSession | null;
  daily_series: {
    date: string;
    label: string;
    sales_total: number;
    collected_total: number;
    gross_margin: number | null;
  }[];
  top_products: {
    product_id: string;
    name: string;
    category: ProductCategory;
    qty_sold: number;
    revenue: number;
  }[];
  top_debtors: Customer[];
  unread_notifications: number;
  recent_ai_report: AIReport | null;
}

export interface ApiErrorPayload {
  code: string;
  message: string;
}

export type ErrorSeverity = 'warning' | 'error' | 'fatal';
export type ErrorSource = 'frontend' | 'backend';

export interface ErrorLog extends BaseEntity {
  source: ErrorSource;
  severity: ErrorSeverity;
  error_code: string;
  message: string;
  stack_excerpt: string;
  route: string;
  actor_hash: string;
  role: Role | 'anonymous';
  app_version: string;
  device_summary: string;
  pii_scrubbed: boolean;
  scrubbed_fields_count: number;
  external_tracker_status: 'sent' | 'fallback_local' | 'disabled';
  external_event_id: string | null;
  resolved: boolean;
  resolved_at: string | null;
  occurred_at: string;
}

export type BackupCadence = 'daily' | 'weekly' | 'monthly';
export type RestoreTestStatus = 'not_tested' | 'passed' | 'failed';

export interface BackupRun extends BaseEntity {
  cadence: BackupCadence;
  period_key: string;
  triggered_by: 'scheduled' | 'manual';
  status: 'completed' | 'failed';
  checksum_sha256: string;
  size_bytes: number;
  counts: {
    products: number;
    customers: number;
    suppliers: number;
    drivers: number;
    sales: number;
    deposit_records: number;
    expenses: number;
    stock_movements: number;
  };
  restore_test_status: RestoreTestStatus;
  restore_tested_at: string | null;
  restore_test_duration_ms: number | null;
  restore_test_details: string | null;
  is_simulated_failure: boolean;
  snapshot_payload?: string;
}

export type UsageEventName =
  | 'page_view'
  | 'sale_funnel_start'
  | 'sale_funnel_product_added'
  | 'sale_funnel_customer_selected'
  | 'sale_funnel_payment_chosen'
  | 'sale_funnel_completed'
  | 'sale_funnel_abandoned'
  | 'offline_sale_queued'
  | 'offline_sale_synced'
  | 'export_generated'
  | 'ai_query';

export interface UsageEvent extends BaseEntity {
  session_anon_id: string;
  actor_role: Role;
  event_name: UsageEventName;
  screen: string;
  duration_ms: number | null;
  metadata: Record<string, string | number | boolean>;
  occurred_at: string;
}

export interface SystemHealthSummary {
  status: 'healthy' | 'degraded' | 'critical';
  checked_at: string;
  uptime_seconds: number;
  node_memory_mb: number;
  sentry_configured: boolean;
  tracker_mode: 'sentry_with_errorlog_fallback' | 'errorlog_fallback';
  errors_24h: number;
  unresolved_errors: number;
  pii_fields_redacted_total: number;
  last_backup_at: string | null;
  last_restore_test_status: RestoreTestStatus;
  last_restore_tested_at: string | null;
  db_counts: {
    products: number;
    customers: number;
    sales: number;
    stock_movements: number;
  };
  items: ErrorLog[];
}

export interface BackupCenterSummary {
  last_daily: BackupRun | null;
  last_weekly: BackupRun | null;
  last_monthly: BackupRun | null;
  restore_tests_passed: number;
  restore_tests_failed: number;
  items: BackupRun[];
}

export interface NewSaleFunnelStats {
  starts: number;
  product_added: number;
  payment_chosen: number;
  completed: number;
  abandoned: number;
  completion_rate_pct: number;
  avg_sale_duration_ms: number;
  median_sale_duration_ms: number;
  p95_sale_duration_ms: number;
  under_20s_pct: number;
}

export interface UsageSummary {
  days: number;
  total_events: number;
  unique_anon_sessions: number;
  new_sale_funnel: NewSaleFunnelStats;
  top_screens: {screen: string; views: number}[];
  events_by_role: {role: Role; count: number}[];
  recent_events: UsageEvent[];
}

export type ForecastRiskStatus = 'critical' | 'soon' | 'ok';

export interface StockForecast extends BaseEntity {
  product_id: string;
  product_name: string;
  category: ProductCategory;
  brand: string;
  size: string;
  is_returnable: boolean;
  cost_price: number;
  deposit_amount: number;
  qty_full: number;
  qty_empty: number;
  low_stock_threshold: number;
  sold_7d: number;
  sold_30d: number;
  data_days: number;
  is_reliable: boolean;
  reliability_label: 'fiable' | 'estimation peu fiable';
  daily_velocity: number;
  days_until_stockout: number | null;
  risk_status: ForecastRiskStatus;
  target_stock: number;
  raw_need: number;
  empties_available: number;
  empties_to_send: number;
  new_bottles_needed: number;
  suggested_qty: number;
  estimated_cost: number;
  computed_at: string;
  forecast_date_key: string;
}

export interface ForecastOverview {
  last_computed_at: string | null;
  forecast_date_key: string;
  total_products: number;
  critical_count: number;
  soon_count: number;
  unreliable_count: number;
  total_suggested_units: number;
  total_estimated_cost: number;
  items: StockForecast[];
}

export type SupplierOrderStatus = 'draft' | 'sent' | 'converted' | 'cancelled';

export interface SupplierOrderLine {
  product_id: string;
  product_name: string;
  qty_to_order: number;
  empties_to_send: number;
  qty_empty_available: number;
  unit_cost: number;
  line_cost: number;
  days_until_stockout: number | null;
  is_reliable: boolean;
}

export interface SupplierOrderDraft extends BaseEntity {
  supplier_id: string;
  supplier_name: string;
  supplier_phone: string;
  items: SupplierOrderLine[];
  total_units: number;
  total_empties_to_send: number;
  estimated_total_cost: number;
  ai_message: string;
  status: SupplierOrderStatus;
  generated_by: string;
  approved_by: string | null;
  approved_at: string | null;
  sent_channel: 'whatsapp' | 'manual' | null;
  restock_id: string | null;
}

export type CreditRiskLevel = 'low' | 'medium' | 'high';

export interface CreditRiskFactor {
  key: string;
  label: string;
  impact: 'positive' | 'neutral' | 'negative';
  detail: string;
}

export interface CreditScore {
  risk_level: CreditRiskLevel;
  risk_label: string;
  score?: number;
  factors?: CreditRiskFactor[];
  suggested_credit_limit?: number;
  computed_at?: string;
  restricted?: boolean;
}

export type CertifiedStatementPeriodMonths = 6 | 12;
export type CertifiedStatementStatus = 'active' | 'revoked';

export interface CertifiedStatementMonthRow {
  month_key: string;
  month_label: string;
  sales_count: number;
  revenue_excl_deposit: number;
  deposits_charged: number;
  cogs: number;
  gross_margin: number;
  expenses_total: number;
  commissions_total: number;
  losses_cost: number;
  net_profit: number;
}

export interface CertifiedStatementSummaryTotals {
  sales_count: number;
  revenue_excl_deposit: number;
  deposits_charged: number;
  cogs: number;
  gross_margin: number;
  expenses_total: number;
  commissions_total: number;
  losses_cost: number;
  net_profit: number;
  cash_collected: number;
  mobile_money_collected: number;
  bank_collected: number;
  other_collected: number;
  expenses_by_category: Record<string, number>;
  products_breakdown: {name: string; qty: number; revenue: number; margin: number}[];
  customer_debts_total: number;
  deposits_held_total: number;
  supplier_debts_total: number;
}

export interface CertifiedStatement extends BaseEntity {
  reference_number: string;
  verification_code: string;
  depot_name: string;
  depot_city: string;
  depot_address: string;
  depot_phone: string;
  period_months: CertifiedStatementPeriodMonths;
  period_start_iso: string;
  period_end_iso: string;
  period_start_label: string;
  period_end_label: string;
  totals: CertifiedStatementSummaryTotals;
  monthly_breakdown: CertifiedStatementMonthRow[];
  ai_summary: string;
  ai_reviewed_by: string;
  ai_reviewed_at: string;
  disclaimer: string;
  canonical_payload: string;
  sha256_hash: string;
  status: CertifiedStatementStatus;
  generated_by: string;
  revoked_at: string | null;
  revoked_by: string | null;
  revoke_reason: string | null;
}

export interface PublicStatementVerificationResult {
  found: boolean;
  valid: boolean;
  verdict: 'authentic' | 'revoked' | 'tampered' | 'not_found';
  status_label: string;
  message: string;
  mismatches?: string[];
  statement?: {
    reference_number: string;
    verification_code: string;
    depot_name: string;
    depot_city: string;
    period_months: CertifiedStatementPeriodMonths;
    period_start_label: string;
    period_end_label: string;
    generated_at: string;
    status: CertifiedStatementStatus;
    revoked_at: string | null;
    revoke_reason: string | null;
    sha256_hash: string;
    disclaimer: string;
    ai_summary: string;
    totals: CertifiedStatementSummaryTotals;
    monthly_breakdown: CertifiedStatementMonthRow[];
  };
}
