import {createHash} from 'node:crypto';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  AIReport,
  AppNotification,
  AuditLog,
  BackupRecord,
  BackupRun,
  CashSession,
  CertifiedStatement,
  Customer,
  DashboardStats,
  Delivery,
  DepositRecord,
  Depot,
  Driver,
  ErrorLog,
  Expense,
  Membership,
  Payment,
  Product,
  Restock,
  Sale,
  SaleItem,
  StockForecast,
  StockMovement,
  Supplier,
  SupplierOrderDraft,
  UsageEvent,
} from '../app/core/domain/models';
import {computeSaleTotals} from '../app/core/domain/calculations';
import {getAbidjanDateKey} from '../app/core/domain/format';

export interface DatabaseSchema {
  version: number;
  depots: Depot[];
  memberships: Membership[];
  products: Product[];
  stockMovements: StockMovement[];
  customers: Customer[];
  suppliers: Supplier[];
  sales: Sale[];
  saleItems: SaleItem[];
  payments: Payment[];
  depositRecords: DepositRecord[];
  drivers: Driver[];
  deliveries: Delivery[];
  restocks: Restock[];
  expenses: Expense[];
  cashSessions: CashSession[];
  notifications: AppNotification[];
  auditLogs: AuditLog[];
  aiReports: AIReport[];
  backupRecords: BackupRecord[];
  errorLogs: ErrorLog[];
  backupRuns: BackupRun[];
  usageEvents: UsageEvent[];
  stockForecasts: StockForecast[];
  supplierOrderDrafts: SupplierOrderDraft[];
  certifiedStatements: CertifiedStatement[];
  saleCounters: Record<string, number>;
}

const DB_FILE_PATH = join(tmpdir(), 'depotflow-db-v1.json');

let dbInstance: DatabaseSchema | null = null;
const dashboardCache = new Map<string, {expiresAt: number; stats: DashboardStats}>();

export function invalidateDashboardCache(depotId?: string): void {
  if (!depotId) {
    dashboardCache.clear();
    return;
  }
  for (const key of dashboardCache.keys()) {
    if (key.startsWith(`${depotId}:`)) {
      dashboardCache.delete(key);
    }
  }
}

export function getCachedDashboard(cacheKey: string): DashboardStats | null {
  const entry = dashboardCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    dashboardCache.delete(cacheKey);
    return null;
  }
  return entry.stats;
}

export function setCachedDashboard(cacheKey: string, stats: DashboardStats): void {
  dashboardCache.set(cacheKey, {
    expiresAt: Date.now() + 30_000,
    stats,
  });
}

function isoDaysAgo(daysAgo: number, hour = 10, minute = 15): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  d.setUTCHours(hour, minute, 0, 0);
  return d.toISOString();
}

export function buildDemoDatabase(): DatabaseSchema {
  const depotId = 'depot-abengourou-1';
  const nowIso = new Date().toISOString();

  const depot: Depot = {
    id: depotId,
    name: 'Dépôt Abengourou Centre',
    city: 'Abengourou',
    address: 'Avenue Indénié, Quartier Commerce',
    phone: '+225 07 08 11 22 33',
    logo: null,
    currency: 'XOF',
    low_stock_default: 6,
    cash_variance_threshold: 2000,
    debt_overdue_days: 14,
    deposit_overdue_days: 30,
    owner_email: 'owner@depotflow.ci',
    language: 'fr',
    last_weekly_backup_at: null,
    is_deleted: false,
    deleted_at: null,
    created_at: isoDaysAgo(45, 8, 0),
    updated_at: nowIso,
  };

  const memberships: Membership[] = [
    {
      id: 'mem-1',
      depot_id: depotId,
      user_email: 'owner@depotflow.ci',
      full_name: 'Kouamé Yao',
      role: 'owner',
      is_active: true,
      preferred_language: 'fr',
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(45, 8, 0),
      updated_at: nowIso,
    },
    {
      id: 'mem-2',
      depot_id: depotId,
      user_email: 'gerant@depotflow.ci',
      full_name: 'Konan Adjoua',
      role: 'manager',
      is_active: true,
      preferred_language: 'fr',
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(40, 8, 0),
      updated_at: nowIso,
    },
    {
      id: 'mem-3',
      depot_id: depotId,
      user_email: 'caissier@depotflow.ci',
      full_name: 'Traoré Moussa',
      role: 'cashier',
      is_active: true,
      preferred_language: 'fr',
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(35, 8, 0),
      updated_at: nowIso,
    },
    {
      id: 'mem-4',
      depot_id: depotId,
      user_email: 'livreur@depotflow.ci',
      full_name: 'Bamba Ibrahim',
      role: 'driver',
      is_active: true,
      preferred_language: 'fr',
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(35, 8, 0),
      updated_at: nowIso,
    },
  ];

  const products: Product[] = [
    {
      id: 'prod-gas-6-petro',
      depot_id: depotId,
      name: 'Gaz Petro Ivoire 6 kg',
      category: 'gas',
      brand: 'Petro Ivoire',
      size: '6 kg',
      sale_price: 2000,
      cost_price: 1700,
      deposit_amount: 12000,
      is_returnable: true,
      qty_full: 44,
      qty_empty: 18,
      low_stock_threshold: 10,
      is_favorite: true,
      is_active: true,
      image: null,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(40),
      updated_at: nowIso,
    },
    {
      id: 'prod-gas-6-oryx',
      depot_id: depotId,
      name: 'Gaz Oryx 6 kg',
      category: 'gas',
      brand: 'Oryx Gaz',
      size: '6 kg',
      sale_price: 2000,
      cost_price: 1720,
      deposit_amount: 12000,
      is_returnable: true,
      qty_full: 31,
      qty_empty: 14,
      low_stock_threshold: 8,
      is_favorite: true,
      is_active: true,
      image: null,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(40),
      updated_at: nowIso,
    },
    {
      id: 'prod-gas-6-total',
      depot_id: depotId,
      name: 'Gaz TotalEnergies 6 kg',
      category: 'gas',
      brand: 'TotalEnergies',
      size: '6 kg',
      sale_price: 2000,
      cost_price: 1710,
      deposit_amount: 12500,
      is_returnable: true,
      qty_full: 5,
      qty_empty: 19,
      low_stock_threshold: 8,
      is_favorite: false,
      is_active: true,
      image: null,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(40),
      updated_at: nowIso,
    },
    {
      id: 'prod-gas-12-petro',
      depot_id: depotId,
      name: 'Gaz Petro Ivoire 12,5 kg',
      category: 'gas',
      brand: 'Petro Ivoire',
      size: '12,5 kg',
      sale_price: 5200,
      cost_price: 4550,
      deposit_amount: 18000,
      is_returnable: true,
      qty_full: 26,
      qty_empty: 12,
      low_stock_threshold: 8,
      is_favorite: true,
      is_active: true,
      image: null,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(40),
      updated_at: nowIso,
    },
    {
      id: 'prod-gas-12-shell',
      depot_id: depotId,
      name: 'Gaz Vivo Shell 12,5 kg',
      category: 'gas',
      brand: 'Shell Gaz',
      size: '12,5 kg',
      sale_price: 5200,
      cost_price: 4580,
      deposit_amount: 18000,
      is_returnable: true,
      qty_full: 19,
      qty_empty: 9,
      low_stock_threshold: 6,
      is_favorite: true,
      is_active: true,
      image: null,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(40),
      updated_at: nowIso,
    },
    {
      id: 'prod-gas-38-oryx',
      depot_id: depotId,
      name: 'Gaz Oryx Pro 38 kg',
      category: 'gas',
      brand: 'Oryx Gaz',
      size: '38 kg',
      sale_price: 22500,
      cost_price: 19800,
      deposit_amount: 45000,
      is_returnable: true,
      qty_full: 4,
      qty_empty: 3,
      low_stock_threshold: 3,
      is_favorite: false,
      is_active: true,
      image: null,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(40),
      updated_at: nowIso,
    },
    {
      id: 'prod-water-20l',
      depot_id: depotId,
      name: 'Bidon Eau Céleste 20 L',
      category: 'water',
      brand: 'Céleste',
      size: '20 L',
      sale_price: 1500,
      cost_price: 1050,
      deposit_amount: 3500,
      is_returnable: true,
      qty_full: 38,
      qty_empty: 24,
      low_stock_threshold: 10,
      is_favorite: true,
      is_active: true,
      image: null,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(40),
      updated_at: nowIso,
    },
    {
      id: 'prod-water-pack-15',
      depot_id: depotId,
      name: 'Pack Eau Awa 1,5 L (×6)',
      category: 'water',
      brand: 'Awa',
      size: 'Pack 1,5 L',
      sale_price: 1800,
      cost_price: 1350,
      deposit_amount: 0,
      is_returnable: false,
      qty_full: 62,
      qty_empty: 0,
      low_stock_threshold: 15,
      is_favorite: true,
      is_active: true,
      image: null,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(40),
      updated_at: nowIso,
    },
    {
      id: 'prod-water-sachet',
      depot_id: depotId,
      name: 'Pack Sachets Eau Fraîche (×30)',
      category: 'water',
      brand: 'Comoé Pure',
      size: 'Sachet 500 ml',
      sale_price: 500,
      cost_price: 325,
      deposit_amount: 0,
      is_returnable: false,
      qty_full: 140,
      qty_empty: 0,
      low_stock_threshold: 25,
      is_favorite: true,
      is_active: true,
      image: null,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(40),
      updated_at: nowIso,
    },
    {
      id: 'prod-acc-detendeur',
      depot_id: depotId,
      name: 'Détendeur sécurité B12',
      category: 'accessory',
      brand: 'GazaTech',
      size: 'Standard',
      sale_price: 3500,
      cost_price: 2400,
      deposit_amount: 0,
      is_returnable: false,
      qty_full: 16,
      qty_empty: 0,
      low_stock_threshold: 4,
      is_favorite: false,
      is_active: true,
      image: null,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(40),
      updated_at: nowIso,
    },
  ];

  const customerDefs: {
    id: string;
    name: string;
    phone: string;
    type: Customer['type'];
    address: string;
    neighborhood: string;
    credit_limit: number;
    notes: string;
  }[] = [
    {id: 'cust-1', name: 'Maquis Le Palmier d\'Or', phone: '+225 07 45 12 89 01', type: 'restaurant', address: 'Rue des Jardins, face station', neighborhood: 'Commerce', credit_limit: 120000, notes: 'Commande régulière chaque 2 jours'},
    {id: 'cust-2', name: 'Restaurant Chez Tantie Akissi', phone: '+225 05 64 23 11 40', type: 'restaurant', address: 'Carrefour Château', neighborhood: 'Plateau', credit_limit: 90000, notes: 'Utilise 12,5 kg et 38 kg'},
    {id: 'cust-3', name: 'Boulangerie Indénié', phone: '+225 01 40 99 88 12', type: 'business', address: 'Boulevard Houphouët', neighborhood: 'Commerce', credit_limit: 150000, notes: 'Facturation hebdomadaire'},
    {id: 'cust-4', name: 'Maquis La Terrasse', phone: '+225 07 78 55 32 10', type: 'restaurant', address: 'Près du marché central', neighborhood: 'Cafétou', credit_limit: 60000, notes: 'Sachets d\'eau et gaz 12,5 kg'},
    {id: 'cust-5', name: 'Mme Koffi Amoin', phone: '+225 05 44 19 82 33', type: 'individual', address: 'Lot 42, près école primaire', neighborhood: 'Hévéa', credit_limit: 25000, notes: ''},
    {id: 'cust-6', name: 'M. N\'Guessan Didier', phone: '+225 07 12 34 56 78', type: 'individual', address: 'Villa 18, Résidentiel', neighborhood: 'Plateau', credit_limit: 30000, notes: 'Livraison matin uniquement'},
    {id: 'cust-7', name: 'Hôtel Comoé Évasion', phone: '+225 01 52 71 63 04', type: 'business', address: 'Route de Bettié', neighborhood: 'Agnikro', credit_limit: 200000, notes: 'Client grand compte bidons 20 L'},
    {id: 'cust-8', name: 'Garbadrome du Carrefour', phone: '+225 07 88 14 27 55', type: 'restaurant', address: 'Rond-point Sokoura', neighborhood: 'Sokoura', credit_limit: 45000, notes: 'Client fidèle gaz 6 kg'},
    {id: 'cust-9', name: 'Mlle Diallo Mariam', phone: '+225 05 91 22 47 18', type: 'individual', address: 'Cour commune B', neighborhood: 'Dioulakro', credit_limit: 20000, notes: ''},
    {id: 'cust-10', name: 'Clinique Saint-Marc', phone: '+225 07 33 65 41 09', type: 'business', address: 'Avenue du Lycée', neighborhood: 'Plateau', credit_limit: 100000, notes: 'Bidons 20 L et packs Awa'},
    {id: 'cust-11', name: 'M. Brou Alphonse', phone: '+225 01 77 31 05 92', type: 'individual', address: 'Rue des Écoles', neighborhood: 'Hévéa', credit_limit: 15000, notes: ''},
    {id: 'cust-12', name: 'Espace Grillades Abengourou', phone: '+225 07 66 20 84 11', type: 'restaurant', address: 'Zone artisanale', neighborhood: 'Cafétou', credit_limit: 80000, notes: ''},
    {id: 'cust-13', name: 'Mme Yao Clarisse', phone: '+225 05 18 74 36 29', type: 'individual', address: 'Près pharmacie centrale', neighborhood: 'Commerce', credit_limit: 20000, notes: ''},
    {id: 'cust-14', name: 'Collège Moderne Indénié', phone: '+225 07 51 90 42 77', type: 'business', address: 'Quartier Administratif', neighborhood: 'Plateau', credit_limit: 120000, notes: 'Cantine scolaire'},
    {id: 'cust-15', name: 'M. Koné Souleymane', phone: '+225 01 23 89 45 61', type: 'individual', address: 'Secteur Mosquée', neighborhood: 'Dioulakro', credit_limit: 25000, notes: ''},
  ];

  const customers: Customer[] = customerDefs.map((c) => ({
    ...c,
    depot_id: depotId,
    balance_due: 0,
    deposits_held: 0,
    is_blocked: false,
    is_deleted: false,
    deleted_at: null,
    created_at: isoDaysAgo(38),
    updated_at: nowIso,
  }));

  const suppliers: Supplier[] = [
    {
      id: 'sup-1',
      depot_id: depotId,
      name: 'Petro Ivoire Distribution Est',
      phone: '+225 27 35 91 40 00',
      balance_owed: 0,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(40),
      updated_at: nowIso,
    },
    {
      id: 'sup-2',
      depot_id: depotId,
      name: 'Solibra & Eaux Minérales CI',
      phone: '+225 27 35 91 82 10',
      balance_owed: 120000,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(40),
      updated_at: nowIso,
    },
  ];

  const drivers: Driver[] = [
    {
      id: 'drv-1',
      depot_id: depotId,
      name: 'Bamba Ibrahim',
      phone: '+225 07 55 44 33 22',
      vehicle: 'Tricycle Apsonic 200cc',
      commission_type: 'fixed',
      commission_value: 500,
      user_email: 'livreur@depotflow.ci',
      is_active: true,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(35),
      updated_at: nowIso,
    },
    {
      id: 'drv-2',
      depot_id: depotId,
      name: 'Coulibaly Seydou',
      phone: '+225 05 11 98 76 54',
      vehicle: 'Moto Cargo Yamaha',
      commission_type: 'fixed',
      commission_value: 600,
      user_email: 'seydou@depotflow.ci',
      is_active: true,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(35),
      updated_at: nowIso,
    },
  ];

  const prodMap = new Map(products.map((p) => [p.id, p]));
  const custMap = new Map(customers.map((c) => [c.id, c]));

  const sales: Sale[] = [];
  const saleItems: SaleItem[] = [];
  const payments: Payment[] = [];
  const depositRecords: DepositRecord[] = [];
  const stockMovements: StockMovement[] = [];
  const deliveries: Delivery[] = [];
  let saleSeq = 0;

  // Initial stock movements for audit completeness
  for (const p of products) {
    stockMovements.push({
      id: `sm-init-${p.id}`,
      depot_id: depotId,
      product_id: p.id,
      product_name: p.name,
      type: 'purchase_in',
      state: 'full',
      quantity: p.qty_full,
      unit_cost: p.cost_price,
      reference_type: 'init',
      reference_id: 'onboarding',
      reason: 'Stock initial à la création du dépôt',
      performed_by: 'owner@depotflow.ci',
      date: isoDaysAgo(35, 7, 30),
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(35, 7, 30),
      updated_at: isoDaysAgo(35, 7, 30),
    });
  }

  // Generate 30 days of historical sales + 4 debtor accounts + deposits held
  const debtorIds = new Set(['cust-1', 'cust-2', 'cust-4', 'cust-8']);

  for (let dayOffset = 29; dayOffset >= 0; dayOffset--) {
    const salesForDay = dayOffset === 0 ? 4 : (dayOffset % 3 === 0 ? 3 : 2);
    for (let idx = 0; idx < salesForDay; idx++) {
      saleSeq += 1;
      const saleId = `sale-demo-${saleSeq}`;
      const saleNumber = `V-2026-${String(saleSeq).padStart(5, '0')}`;
      const saleDate = isoDaysAgo(dayOffset, 8 + idx * 3, (saleSeq * 7) % 55);

      const pickCustIdx = (saleSeq * 5 + idx) % customers.length;
      const customer = customers[pickCustIdx];
      const isDelivery = saleSeq % 4 === 0;

      // Deterministic basket per sale
      const rawItems =
        saleSeq % 5 === 0
          ? [
              {product_id: 'prod-gas-38-oryx', quantity: 1, empties_returned: 1},
              {product_id: 'prod-water-20l', quantity: 3, empties_returned: 3},
            ]
          : saleSeq % 3 === 0
          ? [
              {product_id: 'prod-gas-12-petro', quantity: 2, empties_returned: saleSeq % 6 === 0 ? 1 : 2},
              {product_id: 'prod-water-pack-15', quantity: 2, empties_returned: 0},
            ]
          : saleSeq % 2 === 0
          ? [
              {product_id: 'prod-gas-6-petro', quantity: 2, empties_returned: 2},
              {product_id: 'prod-water-sachet', quantity: 5, empties_returned: 0},
            ]
          : [
              {product_id: 'prod-gas-6-oryx', quantity: 1, empties_returned: saleSeq % 7 === 0 ? 0 : 1},
              {product_id: 'prod-water-20l', quantity: 2, empties_returned: 2},
            ];

      const totals = computeSaleTotals(rawItems, saleSeq % 9 === 0 ? 500 : 0, prodMap);

      // Make sure the 4 specific debtors carry realistic unpaid/partial balances in recent days
      let paidAmount = totals.total_due;
      if (debtorIds.has(customer.id) && dayOffset <= 10 && idx === 0) {
        paidAmount = customer.id === 'cust-1' || customer.id === 'cust-4' ? 0 : Math.round(totals.total_due * 0.4);
      }
      const paymentStatus: Sale['payment_status'] =
        paidAmount >= totals.total_due ? 'paid' : paidAmount > 0 ? 'partial' : 'unpaid';

      const debtAdded = Math.max(0, totals.total_due - paidAmount);
      customer.balance_due += debtAdded;
      customer.deposits_held += totals.deposit_total;

      const sale: Sale = {
        id: saleId,
        depot_id: depotId,
        number: saleNumber,
        client_uuid: `seed-uuid-${saleSeq}`,
        date: saleDate,
        customer_id: customer.id,
        customer_name: customer.name,
        channel: isDelivery ? 'delivery' : 'counter',
        subtotal: totals.subtotal,
        discount: totals.discount,
        deposit_total: totals.deposit_total,
        total_due: totals.total_due,
        paid_amount: paidAmount,
        payment_status: paymentStatus,
        cogs: totals.cogs,
        gross_margin: totals.gross_margin,
        status: 'completed',
        cancel_reason: null,
        cashier_email: saleSeq % 2 === 0 ? 'caissier@depotflow.ci' : 'gerant@depotflow.ci',
        cash_session_id: dayOffset === 0 ? 'cs-today' : `cs-day-${dayOffset}`,
        is_deleted: false,
        deleted_at: null,
        created_at: saleDate,
        updated_at: saleDate,
      };
      sales.push(sale);

      for (const item of totals.items) {
        const si: SaleItem = {
          id: `si-${saleSeq}-${item.product_id}`,
          depot_id: depotId,
          sale_id: saleId,
          product_id: item.product_id,
          product_name: item.product_name,
          quantity: item.quantity,
          unit_price: item.unit_price,
          unit_cost: item.unit_cost,
          empties_returned: item.empties_returned,
          deposits_charged: item.deposits_charged,
          line_total: item.line_total,
          is_deleted: false,
          deleted_at: null,
        };
        saleItems.push(si);

        if (item.deposits_charged > 0) {
          const prod = prodMap.get(item.product_id)!;
          const qtyUnreturned = item.quantity - item.empties_returned;
          depositRecords.push({
            id: `dep-${saleSeq}-${item.product_id}`,
            depot_id: depotId,
            customer_id: customer.id,
            customer_name: customer.name,
            product_id: item.product_id,
            product_name: prod.name,
            quantity: qtyUnreturned,
            amount: item.deposits_charged,
            status: 'held',
            sale_id: saleId,
            returned_at: null,
            is_deleted: false,
            deleted_at: null,
            created_at: saleDate,
            updated_at: saleDate,
          });
        }
      }

      if (paidAmount > 0) {
        const isMoMo = saleSeq % 5 === 0;
        payments.push({
          id: `pay-${saleSeq}`,
          depot_id: depotId,
          sale_id: saleId,
          customer_id: customer.id,
          amount: paidAmount,
          method: isMoMo ? 'mobile_money' : 'cash',
          mobile_provider: isMoMo ? (saleSeq % 2 === 0 ? 'wave' : 'orange') : null,
          reference: isMoMo ? `WV-${10400 + saleSeq}` : '',
          type: 'sale_payment',
          received_by: sale.cashier_email,
          date: saleDate,
          is_deleted: false,
          deleted_at: null,
          created_at: saleDate,
          updated_at: saleDate,
        });
      }

      if (isDelivery) {
        const driver = drivers[saleSeq % 2];
        let delStatus: Delivery['status'] = 'delivered';
        if (dayOffset === 0) {
          delStatus = idx === 0 ? 'in_transit' : 'pending';
        } else if (dayOffset === 1 && idx === 1) {
          delStatus = 'assigned';
        }
        deliveries.push({
          id: `del-${saleSeq}`,
          depot_id: depotId,
          sale_id: saleId,
          sale_number: saleNumber,
          sale_total: totals.total_due,
          sale_paid: paidAmount,
          customer_id: customer.id,
          customer_name: customer.name,
          customer_phone: customer.phone,
          driver_id: delStatus === 'pending' ? null : driver.id,
          driver_name: delStatus === 'pending' ? undefined : driver.name,
          address: `${customer.address}, ${customer.neighborhood}`,
          status: delStatus,
          fee: 500,
          driver_commission: delStatus === 'delivered' ? driver.commission_value : 0,
          assigned_at: delStatus === 'pending' ? null : saleDate,
          delivered_at: delStatus === 'delivered' ? saleDate : null,
          failure_reason: null,
          cash_collected: delStatus === 'delivered' ? paidAmount : 0,
          notes: customer.notes || 'Appeler en arrivant',
          is_deleted: false,
          deleted_at: null,
          created_at: saleDate,
          updated_at: saleDate,
        });
      }
    }
  }

  // Ensure every one of the 4 debtor customers definitely has at least one unpaid balance
  for (const dId of debtorIds) {
    const c = custMap.get(dId);
    if (c && c.balance_due === 0) {
      saleSeq += 1;
      const saleId = `sale-demo-debt-${saleSeq}`;
      const saleNumber = `V-2026-${String(saleSeq).padStart(5, '0')}`;
      const dDate = isoDaysAgo(4, 15, 20);
      const totals = computeSaleTotals(
        [{product_id: 'prod-gas-12-petro', quantity: 2, empties_returned: 2}],
        0,
        prodMap,
      );
      c.balance_due += totals.total_due;
      sales.push({
        id: saleId,
        depot_id: depotId,
        number: saleNumber,
        client_uuid: `seed-uuid-debt-${saleSeq}`,
        date: dDate,
        customer_id: c.id,
        customer_name: c.name,
        channel: 'counter',
        subtotal: totals.subtotal,
        discount: 0,
        deposit_total: 0,
        total_due: totals.total_due,
        paid_amount: 0,
        payment_status: 'unpaid',
        cogs: totals.cogs,
        gross_margin: totals.gross_margin,
        status: 'completed',
        cancel_reason: null,
        cashier_email: 'caissier@depotflow.ci',
        cash_session_id: 'cs-day-4',
        is_deleted: false,
        deleted_at: null,
        created_at: dDate,
        updated_at: dDate,
      });
      for (const item of totals.items) {
        saleItems.push({
          id: `si-debt-${saleSeq}-${item.product_id}`,
          depot_id: depotId,
          sale_id: saleId,
          product_id: item.product_id,
          product_name: item.product_name,
          quantity: item.quantity,
          unit_price: item.unit_price,
          unit_cost: item.unit_cost,
          empties_returned: item.empties_returned,
          deposits_charged: item.deposits_charged,
          line_total: item.line_total,
          is_deleted: false,
          deleted_at: null,
        });
      }
    }
  }

  const expenses: Expense[] = [
    {
      id: 'exp-1',
      depot_id: depotId,
      category: 'carburant',
      amount: 12000,
      date: isoDaysAgo(2, 14, 0),
      method: 'cash',
      note: 'Essence tricycles livraisons semaine',
      receipt_url: null,
      recorded_by: 'gerant@depotflow.ci',
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(2, 14, 0),
      updated_at: isoDaysAgo(2, 14, 0),
    },
    {
      id: 'exp-2',
      depot_id: depotId,
      category: 'électricité',
      amount: 24500,
      date: isoDaysAgo(7, 11, 0),
      method: 'mobile_money',
      note: 'Facture CIE mensuelle dépôt',
      receipt_url: null,
      recorded_by: 'owner@depotflow.ci',
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(7, 11, 0),
      updated_at: isoDaysAgo(7, 11, 0),
    },
    {
      id: 'exp-3',
      depot_id: depotId,
      category: 'loyer',
      amount: 85000,
      date: isoDaysAgo(15, 9, 30),
      method: 'bank',
      note: 'Loyer local Quartier Commerce',
      receipt_url: null,
      recorded_by: 'owner@depotflow.ci',
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(15, 9, 30),
      updated_at: isoDaysAgo(15, 9, 30),
    },
    {
      id: 'exp-4',
      depot_id: depotId,
      category: 'entretien',
      amount: 6500,
      date: isoDaysAgo(0, 9, 45),
      method: 'cash',
      note: 'Vidange moto cargo + graissage',
      receipt_url: null,
      recorded_by: 'gerant@depotflow.ci',
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(0, 9, 45),
      updated_at: isoDaysAgo(0, 9, 45),
    },
  ];

  const restocks: Restock[] = [
    {
      id: 'restock-1',
      depot_id: depotId,
      supplier_id: 'sup-1',
      supplier_name: 'Petro Ivoire Distribution Est',
      date: isoDaysAgo(5, 8, 30),
      items: [
        {
          product_id: 'prod-gas-6-petro',
          product_name: 'Gaz Petro Ivoire 6 kg',
          qty_full_received: 30,
          qty_empty_sent: 30,
          unit_cost: 1700,
        },
        {
          product_id: 'prod-gas-12-petro',
          product_name: 'Gaz Petro Ivoire 12,5 kg',
          qty_full_received: 15,
          qty_empty_sent: 15,
          unit_cost: 4550,
        },
      ],
      total_cost: 119250,
      paid_amount: 119250,
      status: 'received',
      received_at: isoDaysAgo(5, 11, 0),
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(5, 8, 30),
      updated_at: isoDaysAgo(5, 11, 0),
    },
  ];

  // Calculate today's cash receipts & expenses for the open session
  const todayKey = getAbidjanDateKey();
  const todayCashReceipts = payments
    .filter((p) => p.method === 'cash' && getAbidjanDateKey(p.date) === todayKey)
    .reduce((acc, p) => acc + p.amount, 0);
  const todayCashExpenses = expenses
    .filter((e) => e.method === 'cash' && getAbidjanDateKey(e.date) === todayKey)
    .reduce((acc, e) => acc + e.amount, 0);
  const openingFloatToday = 25000;

  const cashSessions: CashSession[] = [
    {
      id: 'cs-yesterday',
      depot_id: depotId,
      opened_by: 'caissier@depotflow.ci',
      opened_at: isoDaysAgo(1, 7, 30),
      opening_float: 20000,
      expected_cash: 72400,
      counted_cash: 72000,
      variance: -400,
      status: 'closed',
      closed_by: 'gerant@depotflow.ci',
      closed_at: isoDaysAgo(1, 19, 30),
      note: 'Écart mineur monnaie 400 FCFA',
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(1, 7, 30),
      updated_at: isoDaysAgo(1, 19, 30),
    },
    {
      id: 'cs-today',
      depot_id: depotId,
      opened_by: 'caissier@depotflow.ci',
      opened_at: isoDaysAgo(0, 7, 30),
      opening_float: openingFloatToday,
      expected_cash: openingFloatToday + todayCashReceipts - todayCashExpenses,
      counted_cash: null,
      variance: null,
      status: 'open',
      closed_by: null,
      closed_at: null,
      note: 'Ouverture matinée Abengourou',
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(0, 7, 30),
      updated_at: nowIso,
    },
  ];

  const notifications: AppNotification[] = [
    {
      id: 'notif-1',
      depot_id: depotId,
      user_email: 'owner@depotflow.ci',
      type: 'low_stock',
      title: 'Stock faible : Gaz TotalEnergies 6 kg',
      message: 'Il reste seulement 5 bouteilles pleines (seuil d\'alerte : 8). Pensez à réapprovisionner.',
      link: '/stock',
      is_read: false,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(0, 8, 10),
      updated_at: isoDaysAgo(0, 8, 10),
    },
    {
      id: 'notif-2',
      depot_id: depotId,
      user_email: 'owner@depotflow.ci',
      type: 'delivery_late',
      title: 'Livraison en attente d\'assignation',
      message: 'Une livraison programmée aujourd\'hui n\'est pas encore assignée à un livreur.',
      link: '/deliveries',
      is_read: false,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(0, 9, 0),
      updated_at: isoDaysAgo(0, 9, 0),
    },
  ];

  const auditLogs: AuditLog[] = [
    {
      id: 'audit-1',
      depot_id: depotId,
      user_email: 'owner@depotflow.ci',
      action: 'INIT_DEMO_DEPOT',
      entity: 'Depot',
      entity_id: depotId,
      before: null,
      after: {name: depot.name, city: depot.city},
      device: 'Serveur DepotFlow',
      date: isoDaysAgo(35, 7, 30),
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(35, 7, 30),
      updated_at: isoDaysAgo(35, 7, 30),
    },
    {
      id: 'audit-2',
      depot_id: depotId,
      user_email: 'gerant@depotflow.ci',
      action: 'RECEIVE_RESTOCK',
      entity: 'Restock',
      entity_id: 'restock-1',
      before: null,
      after: {total_cost: 119250, status: 'received'},
      device: 'Android Mobile Chrome',
      date: isoDaysAgo(5, 11, 0),
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(5, 11, 0),
      updated_at: isoDaysAgo(5, 11, 0),
    },
  ];

  const seedSnapshotObj = {
    schema_version: 1,
    cadence: 'weekly',
    exported_at: isoDaysAgo(1, 3, 0),
    depot: {id: depot.id, name: depot.name, city: depot.city, currency: depot.currency},
    products,
    customers,
    suppliers,
    drivers,
    sales,
    sale_items: saleItems,
    payments,
    deposit_records: depositRecords,
    deliveries,
    restocks,
    expenses,
    cash_sessions: cashSessions,
    stock_movements: stockMovements,
    audit_logs: auditLogs,
  };
  const seedSnapshotJson = JSON.stringify(seedSnapshotObj);
  const seedChecksum = createHash('sha256').update(seedSnapshotJson).digest('hex');
  const seedSizeBytes = Buffer.byteLength(seedSnapshotJson, 'utf-8');

  const backupRuns: BackupRun[] = [
    {
      id: 'bkprun-seed-daily',
      depot_id: depotId,
      cadence: 'daily',
      period_key: getAbidjanDateKey(),
      triggered_by: 'scheduled',
      status: 'completed',
      checksum_sha256: seedChecksum,
      size_bytes: seedSizeBytes,
      counts: {
        products: products.length,
        customers: customers.length,
        suppliers: suppliers.length,
        drivers: drivers.length,
        sales: sales.length,
        deposit_records: depositRecords.length,
        expenses: expenses.length,
        stock_movements: stockMovements.length,
      },
      restore_test_status: 'not_tested',
      restore_tested_at: null,
      restore_test_duration_ms: null,
      restore_test_details: null,
      is_simulated_failure: false,
      snapshot_payload: seedSnapshotJson,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(0, 3, 5),
      updated_at: isoDaysAgo(0, 3, 5),
    },
    {
      id: 'bkprun-seed-weekly',
      depot_id: depotId,
      cadence: 'weekly',
      period_key: '2026-W47',
      triggered_by: 'scheduled',
      status: 'completed',
      checksum_sha256: seedChecksum,
      size_bytes: seedSizeBytes,
      counts: {
        products: products.length,
        customers: customers.length,
        suppliers: suppliers.length,
        drivers: drivers.length,
        sales: sales.length,
        deposit_records: depositRecords.length,
        expenses: expenses.length,
        stock_movements: stockMovements.length,
      },
      restore_test_status: 'passed',
      restore_tested_at: isoDaysAgo(1, 3, 12),
      restore_test_duration_ms: 42,
      restore_test_details: `Restauration en bac à sable réussie : empreinte SHA-256 validée (${seedChecksum.slice(0, 12)}…), ${products.length} produits (stock >= 0), ${customers.length} clients et ${sales.length} ventes intègres.`,
      is_simulated_failure: false,
      snapshot_payload: seedSnapshotJson,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(1, 3, 10),
      updated_at: isoDaysAgo(1, 3, 12),
    },
    {
      id: 'bkprun-seed-monthly',
      depot_id: depotId,
      cadence: 'monthly',
      period_key: getAbidjanDateKey().slice(0, 7),
      triggered_by: 'scheduled',
      status: 'completed',
      checksum_sha256: seedChecksum,
      size_bytes: seedSizeBytes,
      counts: {
        products: products.length,
        customers: customers.length,
        suppliers: suppliers.length,
        drivers: drivers.length,
        sales: sales.length,
        deposit_records: depositRecords.length,
        expenses: expenses.length,
        stock_movements: stockMovements.length,
      },
      restore_test_status: 'passed',
      restore_tested_at: isoDaysAgo(3, 2, 15),
      restore_test_duration_ms: 39,
      restore_test_details: `Restauration mensuelle vérifiée (${seedChecksum.slice(0, 12)}…) sans divergence.`,
      is_simulated_failure: false,
      snapshot_payload: seedSnapshotJson,
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(3, 2, 10),
      updated_at: isoDaysAgo(3, 2, 15),
    },
  ];

  const errorLogs: ErrorLog[] = [
    {
      id: 'err-seed-1',
      depot_id: depotId,
      source: 'frontend',
      severity: 'warning',
      error_code: 'OFFLINE_SYNC_CONFLICT',
      message: 'Stock insuffisant lors de la synchronisation hors ligne pour [DONNÉE_PERSONNELLE_MASQUÉE].',
      stack_excerpt: 'OfflineService.syncPendingSales (src/app/core/services/offline.ts)',
      route: '/new-sale',
      actor_hash: 'usr_seedcaissier',
      role: 'cashier',
      app_version: '1.0.0',
      device_summary: 'Android Mobile',
      pii_scrubbed: true,
      scrubbed_fields_count: 1,
      external_tracker_status: 'fallback_local',
      external_event_id: 'evt_seed_001',
      resolved: true,
      resolved_at: isoDaysAgo(1, 16, 20),
      occurred_at: isoDaysAgo(1, 15, 45),
      is_deleted: false,
      deleted_at: null,
      created_at: isoDaysAgo(1, 15, 45),
      updated_at: isoDaysAgo(1, 16, 20),
    },
  ];

  const usageEvents: UsageEvent[] = [];
  const seedDurationsMs = [11800, 14200, 9600, 17400, 13100, 15800, 18900, 10500, 21200, 12400];
  for (let i = 0; i < 10; i++) {
    const sessId = `anon_seed_${i + 1}`;
    const role = i % 3 === 0 ? 'manager' : 'cashier';
    const dayAgo = i % 5;
    usageEvents.push(
      {
        id: `ue-seed-pv-${i}`,
        depot_id: depotId,
        session_anon_id: sessId,
        actor_role: role,
        event_name: 'page_view',
        screen: '/new-sale',
        duration_ms: null,
        metadata: {},
        occurred_at: isoDaysAgo(dayAgo, 9 + (i % 6), 10),
        is_deleted: false,
        deleted_at: null,
        created_at: isoDaysAgo(dayAgo, 9 + (i % 6), 10),
        updated_at: isoDaysAgo(dayAgo, 9 + (i % 6), 10),
      },
      {
        id: `ue-seed-st-${i}`,
        depot_id: depotId,
        session_anon_id: sessId,
        actor_role: role,
        event_name: 'sale_funnel_start',
        screen: '/new-sale',
        duration_ms: null,
        metadata: {},
        occurred_at: isoDaysAgo(dayAgo, 9 + (i % 6), 11),
        is_deleted: false,
        deleted_at: null,
        created_at: isoDaysAgo(dayAgo, 9 + (i % 6), 11),
        updated_at: isoDaysAgo(dayAgo, 9 + (i % 6), 11),
      },
      {
        id: `ue-seed-pa-${i}`,
        depot_id: depotId,
        session_anon_id: sessId,
        actor_role: role,
        event_name: 'sale_funnel_product_added',
        screen: '/new-sale',
        duration_ms: null,
        metadata: {category: i % 2 === 0 ? 'gas' : 'water'},
        occurred_at: isoDaysAgo(dayAgo, 9 + (i % 6), 11),
        is_deleted: false,
        deleted_at: null,
        created_at: isoDaysAgo(dayAgo, 9 + (i % 6), 11),
        updated_at: isoDaysAgo(dayAgo, 9 + (i % 6), 11),
      },
    );
    if (i < 9) {
      usageEvents.push(
        {
          id: `ue-seed-pm-${i}`,
          depot_id: depotId,
          session_anon_id: sessId,
          actor_role: role,
          event_name: 'sale_funnel_payment_chosen',
          screen: '/new-sale',
          duration_ms: null,
          metadata: {payment_preset: i % 4 === 0 ? 'mobile_money' : 'cash'},
          occurred_at: isoDaysAgo(dayAgo, 9 + (i % 6), 12),
          is_deleted: false,
          deleted_at: null,
          created_at: isoDaysAgo(dayAgo, 9 + (i % 6), 12),
          updated_at: isoDaysAgo(dayAgo, 9 + (i % 6), 12),
        },
        {
          id: `ue-seed-cmp-${i}`,
          depot_id: depotId,
          session_anon_id: sessId,
          actor_role: role,
          event_name: 'sale_funnel_completed',
          screen: '/new-sale',
          duration_ms: seedDurationsMs[i],
          metadata: {channel: i % 4 === 0 ? 'delivery' : 'counter'},
          occurred_at: isoDaysAgo(dayAgo, 9 + (i % 6), 12),
          is_deleted: false,
          deleted_at: null,
          created_at: isoDaysAgo(dayAgo, 9 + (i % 6), 12),
          updated_at: isoDaysAgo(dayAgo, 9 + (i % 6), 12),
        },
      );
    } else {
      usageEvents.push({
        id: `ue-seed-ab-${i}`,
        depot_id: depotId,
        session_anon_id: sessId,
        actor_role: role,
        event_name: 'sale_funnel_abandoned',
        screen: '/new-sale',
        duration_ms: 8200,
        metadata: {items_count: 1},
        occurred_at: isoDaysAgo(dayAgo, 9 + (i % 6), 12),
        is_deleted: false,
        deleted_at: null,
        created_at: isoDaysAgo(dayAgo, 9 + (i % 6), 12),
        updated_at: isoDaysAgo(dayAgo, 9 + (i % 6), 12),
      });
    }
  }

  return {
    version: 1,
    depots: [depot],
    memberships,
    products,
    stockMovements,
    customers,
    suppliers,
    sales,
    saleItems,
    payments,
    depositRecords,
    drivers,
    deliveries,
    restocks,
    expenses,
    cashSessions,
    notifications,
    auditLogs,
    aiReports: [],
    backupRecords: [],
    errorLogs,
    backupRuns,
    usageEvents,
    stockForecasts: [],
    supplierOrderDrafts: [],
    certifiedStatements: [],
    saleCounters: {
      [depotId]: saleSeq,
    },
  };
}

export function getDb(): DatabaseSchema {
  if (dbInstance) return dbInstance;
  try {
    if (existsSync(DB_FILE_PATH)) {
      const raw = readFileSync(DB_FILE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as DatabaseSchema;
      if (parsed && Array.isArray(parsed.depots) && parsed.depots.length > 0) {
        if (!Array.isArray(parsed.backupRecords)) {
          parsed.backupRecords = [];
        }
        if (!Array.isArray(parsed.errorLogs)) {
          parsed.errorLogs = [];
        }
        if (!Array.isArray(parsed.backupRuns)) {
          parsed.backupRuns = [];
        }
        if (!Array.isArray(parsed.usageEvents)) {
          parsed.usageEvents = [];
        }
        if (!Array.isArray(parsed.stockForecasts)) {
          parsed.stockForecasts = [];
        }
        if (!Array.isArray(parsed.supplierOrderDrafts)) {
          parsed.supplierOrderDrafts = [];
        }
        if (!Array.isArray(parsed.certifiedStatements)) {
          parsed.certifiedStatements = [];
        }
        dbInstance = parsed;
        return dbInstance;
      }
    }
  } catch {
    // Fall back to fresh demo seed if file is corrupted
  }
  dbInstance = buildDemoDatabase();
  saveDb();
  return dbInstance;
}

export function saveDb(): void {
  if (!dbInstance) return;
  try {
    writeFileSync(DB_FILE_PATH, JSON.stringify(dbInstance), 'utf-8');
  } catch {
    // Ignore FS write error in read-only sandboxes; in-memory state stays live
  }
}

export function resetDemoDb(): DatabaseSchema {
  dbInstance = buildDemoDatabase();
  invalidateDashboardCache();
  saveDb();
  return dbInstance;
}
