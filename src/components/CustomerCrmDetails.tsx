import { useMemo } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  CreditCard,
  FileText,
  IndianRupee,
  Mail,
  MapPin,
  Package,
  Phone,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  User,
} from 'lucide-react';
import type { LiveCallerCrmInfo } from '../types/agent';

interface CustomerCrmDetailsProps {
  crmInfo: LiveCallerCrmInfo | null;
  quotationsData?: unknown;
  compact?: boolean;
  loading?: boolean;
  onRefresh?: () => void;
  title?: string;
}

type RecordObj = Record<string, unknown>;

const ORDER_ARRAY_KEYS = [
  'orders',
  'latest_orders',
  'recent_orders',
  'order_list',
  'orderList',
  'jobs',
  'job_list',
  'invoices',
];

const QUOTE_ARRAY_KEYS = [
  'quotations',
  'quotes',
  'past_quotes',
  'past_quotations',
  'quotation_list',
  'quotationList',
  'history',
];

const SKIP_TOP_KEYS = new Set([
  'speech',
  'next_action',
  'available',
  'error',
  'ok',
  'success',
  'status_code',
  'message',
  'customer',
  'data',
  ...ORDER_ARRAY_KEYS,
  ...QUOTE_ARRAY_KEYS,
]);

const HIDDEN_DETAIL_KEYS = new Set([
  'key',
  'api_key',
  'apikey',
  'secret',
  'token',
  'password',
  'passcode',
  'auth',
  'authorization',
]);

const CURRENCY_KEY_RE =
  /(amount|balance|total|price|cost|rate|due|paid|advance|pending|outstanding|spent|value|subtotal|tax|gst|discount|fee)/i;

const BALANCE_KEYS = [
  'balance',
  'payment_balance',
  'paymentBalance',
  'pending_balance',
  'pendingBalance',
  'due_amount',
  'dueAmount',
  'outstanding',
  'outstanding_balance',
  'closing_balance',
  'balance_due',
  'balanceDue',
];

const TOTAL_SPENT_KEYS = [
  'total_spent',
  'totalSpent',
  'lifetime_value',
  'total_business',
  'total_amount',
  'totalAmount',
  'total_orders_amount',
  'grand_total',
];

const ADVANCE_KEYS = [
  'advance',
  'advance_paid',
  'advancePaid',
  'paid_amount',
  'paidAmount',
  'total_paid',
];

const CUSTOMER_ID_KEYS = [
  'customer_id',
  'customerId',
  'client_id',
  'clientId',
  'id',
  'code',
  'customer_code',
];

const STATUS_KEYS = [
  'latest_order_status',
  'order_status',
  'status',
  'stage',
  'current_status',
  'payment_status',
];

const PHONE_KEYS = ['mobile', 'phone', 'whatsapp', 'whatsapp_number', 'contact_number', 'alt_phone'];
const EMAIL_KEYS = ['email', 'email_id', 'mail'];
const LOCATION_KEYS = ['address', 'city', 'location', 'area', 'place', 'district', 'state'];

function isPlainObject(val: unknown): val is RecordObj {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function humanizeKey(key: string): string {
  return key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (m) => m.toUpperCase())
    .trim();
}

function parseNumeric(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[₹,\s]/g, '');
    if (cleaned && /^-?\d+(\.\d+)?$/.test(cleaned)) {
      const n = Number(cleaned);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function formatInrAmount(val: unknown): string | null {
  const num = parseNumeric(val);
  if (num === null) {
    if (typeof val === 'string' && val.trim()) return val.trim();
    return null;
  }
  return `₹${num.toLocaleString('en-IN', {
    minimumFractionDigits: Number.isInteger(num) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function isBalancePositive(val: unknown): boolean {
  const num = parseNumeric(val);
  return num !== null && num > 0;
}

function findMetricValue(sources: RecordObj[], keys: string[]): unknown {
  for (const src of sources) {
    for (const key of keys) {
      if (src[key] !== undefined && src[key] !== null && src[key] !== '') {
        return src[key];
      }
    }
  }
  return null;
}

function findStringField(sources: RecordObj[], keys: string[]): string | null {
  const val = findMetricValue(sources, keys);
  if (typeof val === 'string' && val.trim()) return val.trim();
  if (typeof val === 'number') return String(val);
  return null;
}

function collectNestedSources(root: RecordObj): RecordObj[] {
  const list: RecordObj[] = [root];
  if (isPlainObject(root.customer)) list.push(root.customer);
  if (isPlainObject(root.profile)) list.push(root.profile);
  if (isPlainObject(root.summary)) list.push(root.summary);
  if (isPlainObject(root.account)) list.push(root.account);
  if (isPlainObject(root.data)) {
    list.push(root.data);
    if (isPlainObject(root.data.customer)) list.push(root.data.customer);
    if (isPlainObject(root.data.profile)) list.push(root.data.profile);
    if (isPlainObject(root.data.summary)) list.push(root.data.summary);
  }
  return list;
}

function extractFirstArray(sources: RecordObj[], keys: string[]): RecordObj[] {
  for (const src of sources) {
    for (const key of keys) {
      const val = src[key];
      if (Array.isArray(val) && val.length > 0) {
        return val.map((item) => (isPlainObject(item) ? item : { value: item }));
      }
    }
  }
  return [];
}

function extractQuotationsArray(quotationsData: unknown): RecordObj[] {
  if (!quotationsData) return [];
  if (Array.isArray(quotationsData)) {
    return quotationsData.map((item) => (isPlainObject(item) ? item : { value: item }));
  }
  if (isPlainObject(quotationsData)) {
    const sources = collectNestedSources(quotationsData);
    return extractFirstArray(sources, QUOTE_ARRAY_KEYS);
  }
  return [];
}

function pickColumns(rows: RecordObj[], maxCols = 6): string[] {
  const preferredOrder = [
    'order_no',
    'order_id',
    'invoice_no',
    'quote_no',
    'quotation_id',
    'quote_id',
    'id',
    'date',
    'order_date',
    'created_at',
    'delivery_date',
    'product',
    'item',
    'title',
    'description',
    'quantity',
    'qty',
    'amount',
    'total',
    'balance',
    'due',
    'status',
    'order_status',
    'payment_status',
  ];

  const allKeys = new Set<string>();
  for (const row of rows) {
    for (const k of Object.keys(row)) {
      if (HIDDEN_DETAIL_KEYS.has(k.toLowerCase())) continue;
      const v = row[k];
      if (v === null || v === undefined || v === '') continue;
      if (Array.isArray(v) && v.length === 0) continue;
      allKeys.add(k);
    }
  }

  const ordered: string[] = [];
  for (const pk of preferredOrder) {
    if (allKeys.has(pk)) {
      ordered.push(pk);
      allKeys.delete(pk);
    }
  }
  for (const remaining of allKeys) {
    ordered.push(remaining);
  }
  return ordered.slice(0, maxCols);
}

function getStatusBadgeClass(status: string): string {
  const s = status.toLowerCase();
  if (
    s.includes('complete') ||
    s.includes('deliver') ||
    s.includes('paid') ||
    s.includes('confirm') ||
    s.includes('ready') ||
    s.includes('approved')
  ) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (
    s.includes('cancel') ||
    s.includes('reject') ||
    s.includes('fail') ||
    s.includes('overdue')
  ) {
    return 'bg-red-50 text-red-700 border-red-200';
  }
  if (
    s.includes('pending') ||
    s.includes('due') ||
    s.includes('hold') ||
    s.includes('partial') ||
    s.includes('wait')
  ) {
    return 'bg-amber-50 text-amber-700 border-amber-200';
  }
  if (
    s.includes('print') ||
    s.includes('process') ||
    s.includes('progress') ||
    s.includes('design') ||
    s.includes('draft') ||
    s.includes('sent')
  ) {
    return 'bg-blue-50 text-[#2563EB] border-blue-200';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

function getInitials(name: string | null | undefined, fallback: string): string {
  const source = (name || fallback || 'C').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function formatScalarValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') {
    if (CURRENCY_KEY_RE.test(key) && !/id|qty|quantity|count|phone|mobile/i.test(key)) {
      return `₹${value.toLocaleString('en-IN', {
        minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
        maximumFractionDigits: 2,
      })}`;
    }
    return value.toLocaleString('en-IN');
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (
      CURRENCY_KEY_RE.test(key) &&
      !/id|qty|quantity|count|phone|mobile|status/i.test(key) &&
      /^-?\d+(\.\d+)?$/.test(trimmed.replace(/,/g, ''))
    ) {
      return formatInrAmount(trimmed) ?? trimmed;
    }
    return trimmed;
  }
  return String(value);
}

/**
 * Renders any arbitrary object or array cleanly as structured dashboard UI
 * (never raw JSON text or <pre> dumps).
 */
export function StructuredRecordView({
  data,
  compact = false,
  depth = 0,
}: {
  data: RecordObj;
  compact?: boolean;
  depth?: number;
}) {
  const scalarEntries: [string, unknown][] = [];
  const nestedObjects: [string, RecordObj][] = [];
  const arrayEntries: [string, unknown[]][] = [];

  for (const [k, v] of Object.entries(data)) {
    if (HIDDEN_DETAIL_KEYS.has(k.toLowerCase())) continue;
    if (v === null || v === undefined || v === '') continue;
    if (Array.isArray(v)) {
      if (v.length > 0) arrayEntries.push([k, v]);
    } else if (isPlainObject(v)) {
      if (Object.keys(v).length > 0 && depth < 3) {
        nestedObjects.push([k, v]);
      }
    } else {
      scalarEntries.push([k, v]);
    }
  }

  if (scalarEntries.length === 0 && nestedObjects.length === 0 && arrayEntries.length === 0) {
    return null;
  }

  return (
    <div className={compact ? 'space-y-2.5' : 'space-y-3.5'}>
      {scalarEntries.length > 0 && (
        <div
          className={`grid gap-2 ${
            compact
              ? 'grid-cols-2 sm:grid-cols-3'
              : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'
          }`}
        >
          {scalarEntries.map(([key, val]) => {
            const displayVal = formatScalarValue(key, val);
            const isStatusField = /status|stage/i.test(key) && typeof val === 'string';
            const isCurrency =
              CURRENCY_KEY_RE.test(key) && !/id|qty|quantity|count|status/i.test(key);
            return (
              <div
                key={key}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-2 min-w-0"
              >
                <div className="text-[10px] font-medium uppercase tracking-wide text-slate-400 truncate">
                  {humanizeKey(key)}
                </div>
                <div className="mt-1 min-w-0">
                  {isStatusField ? (
                    <span
                      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded-full border ${getStatusBadgeClass(
                        displayVal
                      )}`}
                    >
                      {displayVal}
                    </span>
                  ) : (
                    <div
                      className={`text-xs font-medium text-slate-900 break-words ${
                        isCurrency ? 'font-mono tabular-nums font-semibold' : ''
                      }`}
                    >
                      {displayVal}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {nestedObjects.map(([key, obj]) => (
        <div
          key={key}
          className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
            {humanizeKey(key)}
          </div>
          <StructuredRecordView data={obj} compact={compact} depth={depth + 1} />
        </div>
      ))}

      {arrayEntries.map(([key, arr]) => {
        const allPrimitives = arr.every(
          (item) => item === null || ['string', 'number', 'boolean'].includes(typeof item)
        );
        if (allPrimitives) {
          return (
            <div key={key} className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {humanizeKey(key)}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {arr.map((item, idx) => (
                  <span
                    key={`${key}-${idx}`}
                    className="inline-flex items-center px-2 py-0.5 rounded-md border border-slate-200 bg-white text-[11px] text-slate-700"
                  >
                    {formatScalarValue(key, item)}
                  </span>
                ))}
              </div>
            </div>
          );
        }

        const objRows = arr.map((item) => (isPlainObject(item) ? item : { value: item }));
        return (
          <div key={key} className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              {humanizeKey(key)} ({objRows.length})
            </div>
            <DashboardDataTable rows={objRows} compact={compact} />
          </div>
        );
      })}
    </div>
  );
}

function DashboardDataTable({
  rows,
  compact = false,
}: {
  rows: RecordObj[];
  compact?: boolean;
}) {
  const columns = useMemo(() => pickColumns(rows, compact ? 5 : 7), [rows, compact]);
  if (rows.length === 0 || columns.length === 0) return null;

  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="bg-slate-50 border-b border-slate-200">
            {columns.map((col) => (
              <th
                key={col}
                className="px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap"
              >
                {humanizeKey(col)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row, idx) => (
            <tr key={idx} className="hover:bg-slate-50/70 transition-colors">
              {columns.map((col) => {
                const rawVal = row[col];
                const isStatusCol = /status|stage/i.test(col) && typeof rawVal === 'string' && rawVal.trim();
                const isCurrencyCol =
                  CURRENCY_KEY_RE.test(col) && !/id|qty|quantity|count|status/i.test(col);
                const isIdOrDate = /id|no|date|time|created|updated/i.test(col);

                return (
                  <td
                    key={col}
                    className={`px-3 py-2 text-xs text-slate-700 align-top ${
                      isCurrencyCol || isIdOrDate ? 'font-mono tabular-nums whitespace-nowrap' : ''
                    } ${isCurrencyCol ? 'font-semibold text-slate-900' : ''}`}
                  >
                    {isStatusCol ? (
                      <span
                        className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded-full border whitespace-nowrap ${getStatusBadgeClass(
                          rawVal
                        )}`}
                      >
                        {rawVal}
                      </span>
                    ) : Array.isArray(rawVal) ? (
                      <div className="flex flex-wrap gap-1">
                        {rawVal.slice(0, 4).map((el, i) => (
                          <span
                            key={i}
                            className="inline-block px-1.5 py-0.5 rounded bg-slate-100 text-[10px] text-slate-700"
                          >
                            {isPlainObject(el)
                              ? Object.values(el)
                                  .filter((v) => v !== null && v !== undefined && typeof v !== 'object')
                                  .slice(0, 2)
                                  .join(' · ') || 'Item'
                              : String(el)}
                          </span>
                        ))}
                        {rawVal.length > 4 && (
                          <span className="text-[10px] text-slate-400">
                            +{rawVal.length - 4} more
                          </span>
                        )}
                      </div>
                    ) : isPlainObject(rawVal) ? (
                      <div className="space-y-0.5 text-[11px]">
                        {Object.entries(rawVal)
                          .filter(
                            ([k, v]) =>
                              !HIDDEN_DETAIL_KEYS.has(k.toLowerCase()) &&
                              v !== null &&
                              v !== undefined &&
                              v !== '' &&
                              typeof v !== 'object'
                          )
                          .slice(0, 3)
                          .map(([k, v]) => (
                            <div key={k} className="whitespace-nowrap">
                              <span className="text-slate-400">{humanizeKey(k)}:</span>{' '}
                              <span className="text-slate-800">{formatScalarValue(k, v)}</span>
                            </div>
                          ))}
                      </div>
                    ) : (
                      <span>{formatScalarValue(col, rawVal)}</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function extractBalanceSummary(crmInfo?: LiveCallerCrmInfo | null): {
  balanceText: string | null;
  balanceDue: boolean;
  latestOrderStatus: string | null;
  ordersCount: number;
} {
  if (!crmInfo?.raw) {
    return { balanceText: null, balanceDue: false, latestOrderStatus: null, ordersCount: 0 };
  }
  const sources = collectNestedSources(crmInfo.raw);
  const balanceRaw = findMetricValue(sources, BALANCE_KEYS);
  const orders = extractFirstArray(sources, ORDER_ARRAY_KEYS);
  const firstOrder = orders[0];
  const latestOrderStatus = findStringField(
    firstOrder ? [firstOrder, ...sources] : sources,
    STATUS_KEYS
  );

  return {
    balanceText: formatInrAmount(balanceRaw),
    balanceDue: isBalancePositive(balanceRaw),
    latestOrderStatus,
    ordersCount: orders.length,
  };
}

export function CustomerCrmDetails({
  crmInfo,
  quotationsData,
  compact = false,
  loading = false,
  onRefresh,
  title,
}: CustomerCrmDetailsProps) {
  const parsed = useMemo(() => {
    const raw = crmInfo?.raw ?? null;
    if (!raw) {
      return {
        orders: [] as RecordObj[],
        quotes: extractQuotationsArray(quotationsData),
        extraRecord: {} as RecordObj,
        balanceText: null as string | null,
        balanceDue: false,
        totalSpentText: null as string | null,
        advanceText: null as string | null,
        latestOrderStatus: null as string | null,
        customerId: null as string | null,
        phone: null as string | null,
        email: null as string | null,
        location: null as string | null,
        errorText: null as string | null,
      };
    }

    const sources = collectNestedSources(raw);
    const orders = extractFirstArray(sources, ORDER_ARRAY_KEYS);
    let quotes = extractFirstArray(sources, QUOTE_ARRAY_KEYS);
    const externalQuotes = extractQuotationsArray(quotationsData);
    if (externalQuotes.length > 0) {
      quotes = externalQuotes;
    }

    const balanceRaw = findMetricValue(sources, BALANCE_KEYS);
    const totalSpentRaw = findMetricValue(sources, TOTAL_SPENT_KEYS);
    const advanceRaw = findMetricValue(sources, ADVANCE_KEYS);
    const firstOrder = orders[0];
    const latestOrderStatus = findStringField(
      firstOrder ? [firstOrder, ...sources] : sources,
      STATUS_KEYS
    );

    const customerId = findStringField(sources, CUSTOMER_ID_KEYS);
    const phone = findStringField(sources, PHONE_KEYS) || crmInfo?.mobile || null;
    const email = findStringField(sources, EMAIL_KEYS);
    const location = findStringField(sources, LOCATION_KEYS);
    const errorText = findStringField([raw], ['error']);

    // Build clean extra details map omitting already-displayed primary fields
    const displayedPrimaryKeys = new Set([
      ...SKIP_TOP_KEYS,
      ...BALANCE_KEYS,
      ...TOTAL_SPENT_KEYS,
      ...ADVANCE_KEYS,
      ...CUSTOMER_ID_KEYS,
      ...PHONE_KEYS,
      ...EMAIL_KEYS,
      ...LOCATION_KEYS,
      'name',
      'customer_name',
      'customerName',
      'full_name',
      'fullName',
    ]);

    const extraRecord: RecordObj = {};
    for (const src of sources) {
      for (const [k, v] of Object.entries(src)) {
        if (displayedPrimaryKeys.has(k) || HIDDEN_DETAIL_KEYS.has(k.toLowerCase())) continue;
        if (v === null || v === undefined || v === '') continue;
        if (ORDER_ARRAY_KEYS.includes(k) || QUOTE_ARRAY_KEYS.includes(k)) continue;
        if (extraRecord[k] === undefined) {
          extraRecord[k] = v;
        }
      }
    }

    return {
      orders,
      quotes,
      extraRecord,
      balanceText: formatInrAmount(balanceRaw),
      balanceDue: isBalancePositive(balanceRaw),
      totalSpentText: formatInrAmount(totalSpentRaw),
      advanceText: formatInrAmount(advanceRaw),
      latestOrderStatus,
      customerId,
      phone,
      email,
      location,
      errorText,
    };
  }, [crmInfo, quotationsData]);

  if (loading && !crmInfo) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-5 flex items-center justify-center gap-2.5 text-xs text-slate-500">
        <RefreshCw className="w-4 h-4 animate-spin text-[#2563EB]" />
        <span>Loading customer dashboard from Padmashree...</span>
      </div>
    );
  }

  if (!crmInfo) {
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-5 text-center space-y-2">
        <User className="w-6 h-6 text-slate-300 mx-auto" />
        <p className="text-xs font-medium text-slate-700">No customer record loaded yet</p>
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Fetch Customer Details
          </button>
        )}
      </div>
    );
  }

  const isHit = crmInfo.status === 'hit';
  const fetchedTime = (() => {
    try {
      return new Date(crmInfo.fetchedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  })();

  const hasExtraRecord = Object.keys(parsed.extraRecord).length > 0;

  return (
    <div
      className={`rounded-xl border border-slate-200 bg-white overflow-hidden ${
        compact ? 'text-xs' : ''
      }`}
    >
      {/* Profile Header Banner */}
      <div
        className={`flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 bg-gradient-to-r from-slate-50 to-white ${
          compact ? 'px-3.5 py-3' : 'px-5 py-4'
        }`}
      >
        <div className="flex items-start gap-3 min-w-0">
          <div
            className={`rounded-full flex items-center justify-center font-semibold shrink-0 ${
              compact ? 'w-9 h-9 text-xs' : 'w-11 h-11 text-sm'
            } ${
              isHit
                ? 'bg-[#2563EB] text-white'
                : 'bg-slate-200 text-slate-600'
            }`}
          >
            {getInitials(crmInfo.name, crmInfo.mobile)}
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              {title && (
                <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  {title}
                </span>
              )}
              <h4
                className={`font-semibold text-slate-900 truncate ${
                  compact ? 'text-sm' : 'text-base'
                }`}
              >
                {crmInfo.name || (isHit ? 'Padmashree Customer' : 'No Matching Customer')}
              </h4>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded-full border ${
                  isHit
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : crmInfo.status === 'error'
                    ? 'bg-red-50 text-red-700 border-red-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200'
                }`}
              >
                {isHit ? (
                  <CheckCircle2 className="w-3 h-3" />
                ) : (
                  <AlertTriangle className="w-3 h-3" />
                )}
                {isHit
                  ? 'Verified Match'
                  : crmInfo.status === 'error'
                  ? 'Lookup Error'
                  : 'Not Found'}
              </span>
              {parsed.customerId && (
                <span className="text-[11px] font-mono tabular-nums text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                  ID: {parsed.customerId}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] text-slate-600">
              {(parsed.phone || crmInfo.mobile) && (
                <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                  <Phone className="w-3 h-3 text-slate-400" />
                  {parsed.phone || crmInfo.mobile}
                </span>
              )}
              {parsed.email && (
                <span className="inline-flex items-center gap-1">
                  <Mail className="w-3 h-3 text-slate-400" />
                  {parsed.email}
                </span>
              )}
              {parsed.location && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3 h-3 text-slate-400" />
                  {parsed.location}
                </span>
              )}
              {fetchedTime && (
                <span className="inline-flex items-center gap-1 text-slate-400">
                  <Calendar className="w-3 h-3" />
                  Updated {fetchedTime}
                </span>
              )}
            </div>
          </div>
        </div>

        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors shrink-0"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        )}
      </div>

      <div className={compact ? 'p-3.5 space-y-3.5' : 'p-5 space-y-5'}>
        {/* Action alert if CRM specifies next_action */}
        {crmInfo.nextAction && (
          <div
            className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs ${
              crmInfo.nextAction === 'TRANSFER_TO_STAFF'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-blue-50 border-blue-200 text-blue-900'
            }`}
          >
            <AlertTriangle
              className={`w-4 h-4 shrink-0 mt-0.5 ${
                crmInfo.nextAction === 'TRANSFER_TO_STAFF'
                  ? 'text-amber-600'
                  : 'text-[#2563EB]'
              }`}
            />
            <div>
              <span className="font-semibold">Recommended Next Action: </span>
              <span>{humanizeKey(crmInfo.nextAction)}</span>
            </div>
          </div>
        )}

        {/* Friendly CRM error note */}
        {parsed.errorText && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
            <span>{parsed.errorText}</span>
          </div>
        )}

        {/* Spoken / Agent Summary */}
        {crmInfo.speech && (
          <div className="rounded-lg border border-blue-100 bg-blue-50/50 px-3.5 py-2.5 flex items-start gap-2.5">
            <Sparkles className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-[#2563EB] mb-0.5">
                Customer Summary
              </div>
              <p className="text-xs text-slate-800 leading-relaxed">{crmInfo.speech}</p>
            </div>
          </div>
        )}

        {/* Dashboard KPI Strip */}
        {(parsed.balanceText ||
          parsed.totalSpentText ||
          parsed.advanceText ||
          parsed.orders.length > 0 ||
          parsed.quotes.length > 0 ||
          parsed.latestOrderStatus) && (
          <div
            className={`grid gap-3 ${
              compact
                ? 'grid-cols-2 sm:grid-cols-4'
                : 'grid-cols-2 md:grid-cols-4'
            }`}
          >
            {/* Balance Card */}
            <div
              className={`rounded-lg border p-3 ${
                parsed.balanceDue
                  ? 'border-amber-200 bg-amber-50/60'
                  : 'border-emerald-200 bg-emerald-50/50'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
                <span>Payment Balance</span>
                <IndianRupee
                  className={`w-3.5 h-3.5 ${
                    parsed.balanceDue ? 'text-amber-600' : 'text-emerald-600'
                  }`}
                />
              </div>
              <div
                className={`mt-1.5 font-mono tabular-nums font-bold ${
                  compact ? 'text-sm' : 'text-lg'
                } ${parsed.balanceDue ? 'text-amber-800' : 'text-emerald-800'}`}
              >
                {parsed.balanceText || '₹0'}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {parsed.balanceDue ? 'Amount pending' : 'No dues pending'}
              </div>
            </div>

            {/* Total Business / Advance Card */}
            {parsed.totalSpentText || parsed.advanceText ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
                  <span>{parsed.totalSpentText ? 'Total Value' : 'Advance Paid'}</span>
                  <CreditCard className="w-3.5 h-3.5 text-slate-400" />
                </div>
                <div
                  className={`mt-1.5 font-mono tabular-nums font-bold text-slate-900 ${
                    compact ? 'text-sm' : 'text-lg'
                  }`}
                >
                  {parsed.totalSpentText || parsed.advanceText}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  {parsed.totalSpentText && parsed.advanceText
                    ? `Advance: ${parsed.advanceText}`
                    : 'Recorded in CRM'}
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
                  <span>Latest Status</span>
                  <Package className="w-3.5 h-3.5 text-slate-400" />
                </div>
                <div className="mt-2">
                  {parsed.latestOrderStatus ? (
                    <span
                      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded-full border ${getStatusBadgeClass(
                        parsed.latestOrderStatus
                      )}`}
                    >
                      {parsed.latestOrderStatus}
                    </span>
                  ) : (
                    <span className="text-xs font-medium text-slate-500">No active status</span>
                  )}
                </div>
              </div>
            )}

            {/* Orders Card */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
                <span>Orders</span>
                <ShoppingBag className="w-3.5 h-3.5 text-[#2563EB]" />
              </div>
              <div
                className={`mt-1.5 font-mono tabular-nums font-bold text-slate-900 ${
                  compact ? 'text-sm' : 'text-lg'
                }`}
              >
                {parsed.orders.length}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5 truncate">
                {parsed.latestOrderStatus && (parsed.totalSpentText || parsed.advanceText)
                  ? `Latest: ${parsed.latestOrderStatus}`
                  : parsed.orders.length === 1
                  ? '1 order found'
                  : `${parsed.orders.length} orders found`}
              </div>
            </div>

            {/* Quotations Card */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
                <span>Past Quotes</span>
                <FileText className="w-3.5 h-3.5 text-slate-500" />
              </div>
              <div
                className={`mt-1.5 font-mono tabular-nums font-bold text-slate-900 ${
                  compact ? 'text-sm' : 'text-lg'
                }`}
              >
                {parsed.quotes.length}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {parsed.quotes.length === 0 ? 'None recorded' : 'Saved quotations'}
              </div>
            </div>
          </div>
        )}

        {/* Orders Table */}
        {parsed.orders.length > 0 && (
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h5 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <ShoppingBag className="w-3.5 h-3.5 text-[#2563EB]" />
                Orders ({parsed.orders.length})
              </h5>
            </div>
            <DashboardDataTable rows={parsed.orders} compact={compact} />
          </section>
        )}

        {/* Past Quotations Table */}
        {parsed.quotes.length > 0 && (
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h5 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-[#2563EB]" />
                Past Quotations ({parsed.quotes.length})
              </h5>
            </div>
            <DashboardDataTable rows={parsed.quotes} compact={compact} />
          </section>
        )}

        {/* Additional Customer Profile Details (formatted as structured cards, never raw JSON) */}
        {hasExtraRecord && (
          <section className="space-y-2">
            <h5 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-slate-500" />
              Account &amp; Additional Details
            </h5>
            <StructuredRecordView data={parsed.extraRecord} compact={compact} />
          </section>
        )}

        {/* Empty hit fallback */}
        {!crmInfo.speech &&
          parsed.orders.length === 0 &&
          parsed.quotes.length === 0 &&
          !hasExtraRecord &&
          !parsed.balanceText &&
          !parsed.errorText && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500">
              No additional customer orders, balances, or profile fields were returned for{' '}
              <span className="font-mono font-medium text-slate-700">{crmInfo.mobile}</span>.
            </div>
          )}
      </div>
    </div>
  );
}
