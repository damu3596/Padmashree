import { FormEvent, useState } from 'react';
import {
  AlertCircle,
  Clock,
  Phone,
  RefreshCw,
  Search,
  UserSearch,
  X,
} from 'lucide-react';
import type { LiveCallerCrmInfo } from '../types/agent';
import { CustomerCrmDetails, extractBalanceSummary } from './CustomerCrmDetails';

interface CustomersSearchViewProps {
  authToken?: string | null;
  onRequireAuth?: () => void;
  onOpenDialpad?: (prefillPhone?: string) => void;
}

interface RecentCustomerSearch {
  mobile: string;
  name: string | null;
  balanceText: string | null;
  balanceDue: boolean;
  searchedAt: string;
}

function normalizeIndianMobile(input: string): string {
  const digits = input.replace(/\D/g, '');
  if (digits.length > 10) return digits.slice(-10);
  return digits;
}

export function CustomersSearchView({
  authToken,
  onRequireAuth,
  onOpenDialpad,
}: CustomersSearchViewProps) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notConfigured, setNotConfigured] = useState(false);
  const [activeCrm, setActiveCrm] = useState<LiveCallerCrmInfo | null>(null);
  const [quotationsData, setQuotationsData] = useState<unknown>(null);
  const [quotationsNotice, setQuotationsNotice] = useState<string | null>(null);
  const [recentSearches, setRecentSearches] = useState<RecentCustomerSearch[]>([]);

  const performLookup = async (rawMobile: string) => {
    const mobile10 = normalizeIndianMobile(rawMobile);
    if (mobile10.length !== 10) {
      setError('Enter a valid 10-digit mobile number.');
      return;
    }

    setLoading(true);
    setError(null);
    setNotConfigured(false);
    setQuotationsNotice(null);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }

    try {
      const [crmRes, quoteRes] = await Promise.all([
        fetch('/api/padmashree/customer-lookup', {
          method: 'POST',
          headers,
          body: JSON.stringify({ mobile: mobile10 }),
        }),
        fetch('/api/padmashree/quotations', {
          method: 'POST',
          headers,
          body: JSON.stringify({ mobile: mobile10 }),
        }).catch(() => null),
      ]);

      if (crmRes.status === 401) {
        onRequireAuth?.();
        setError('Please sign in again to search customer records.');
        return;
      }

      const crmPayload = (await crmRes.json().catch(() => null)) as {
        crmInfo?: LiveCallerCrmInfo;
        error?: string;
        configured?: boolean;
      } | null;

      if (!crmRes.ok) {
        if (crmRes.status === 503 || crmPayload?.configured === false) {
          setNotConfigured(true);
        }
        setError(crmPayload?.error || 'Customer lookup failed. Please try again.');
        return;
      }

      const nextCrm = crmPayload?.crmInfo ?? null;
      setActiveCrm(nextCrm);

      if (quoteRes && quoteRes.ok) {
        const qPayload = (await quoteRes.json().catch(() => null)) as {
          data?: unknown;
        } | null;
        setQuotationsData(qPayload?.data ?? null);
      } else if (quoteRes && quoteRes.status !== 503) {
        setQuotationsData(null);
        setQuotationsNotice('Past quotations could not be loaded for this number.');
      } else {
        setQuotationsData(null);
      }

      const bal = extractBalanceSummary(nextCrm);
      setRecentSearches((prev) => {
        const filtered = prev.filter((item) => item.mobile !== mobile10);
        return [
          {
            mobile: mobile10,
            name: nextCrm?.name ?? null,
            balanceText: bal.balanceText,
            balanceDue: bal.balanceDue,
            searchedAt: new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            }),
          },
          ...filtered,
        ].slice(0, 6);
      });
    } catch {
      setError('Network error while connecting to the server.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void performLookup(query);
  };

  return (
    <main className="flex-1 overflow-y-auto bg-[#F8F9FA]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        {/* Page Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <UserSearch className="w-5 h-5 text-[#2563EB]" />
              <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
                Customers
              </h1>
            </div>
            <p className="text-sm text-slate-500">
              Search Padmashree CRM by mobile number to view customer profile, balance, orders, and past quotations in a clean dashboard.
            </p>
          </div>
          {activeCrm && onOpenDialpad && (
            <button
              type="button"
              onClick={() => onOpenDialpad(activeCrm.mobile)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors"
            >
              <Phone className="w-3.5 h-3.5 text-[#2563EB]" />
              Open Live Operations
            </button>
          )}
        </div>

        {/* Search Card */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="tel"
                inputMode="numeric"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Enter 10-digit customer mobile number (e.g. 9876543210)"
                aria-label="Customer mobile number"
                className="w-full pl-10 pr-9 py-2.5 text-sm font-mono tabular-nums bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 placeholder:font-sans focus:outline-none focus:border-[#2563EB] focus:bg-white transition-colors"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={loading || normalizeIndianMobile(query).length !== 10}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
            >
              {loading ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Search className="w-4 h-4" />
              )}
              {loading ? 'Searching...' : 'Search Customer'}
            </button>
          </form>

          {error && (
            <div
              className={`rounded-lg border px-4 py-3 text-xs flex items-start gap-2.5 ${
                notConfigured
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              <AlertCircle
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  notConfigured ? 'text-amber-600' : 'text-red-600'
                }`}
              />
              <div className="space-y-1">
                <p className="font-medium">{error}</p>
                {notConfigured && (
                  <p className="text-[11px] opacity-90">
                    Add <span className="font-mono font-semibold">EXT_API_PADMASHREE_CRM_KEY</span> to the server environment file and restart the app to enable live customer lookups.
                  </p>
                )}
              </div>
            </div>
          )}

          {quotationsNotice && !error && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-800">
              {quotationsNotice}
            </div>
          )}

          {/* Recent Searches Strip */}
          {recentSearches.length > 0 && (
            <div className="pt-1 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                <Clock className="w-3 h-3" />
                Recent:
              </span>
              {recentSearches.map((item) => (
                <button
                  key={item.mobile}
                  type="button"
                  onClick={() => {
                    setQuery(item.mobile);
                    void performLookup(item.mobile);
                  }}
                  className="inline-flex items-center gap-2 px-2.5 py-1 text-[11px] rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 transition-colors"
                >
                  <span className="font-mono tabular-nums font-medium">{item.mobile}</span>
                  {item.name && <span className="text-slate-500">· {item.name}</span>}
                  {item.balanceText && (
                    <span
                      className={`font-mono tabular-nums font-medium ${
                        item.balanceDue ? 'text-amber-700' : 'text-emerald-700'
                      }`}
                    >
                      {item.balanceText}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Results Dashboard */}
        {activeCrm || loading ? (
          <CustomerCrmDetails
            crmInfo={activeCrm}
            quotationsData={quotationsData}
            loading={loading}
            onRefresh={activeCrm ? () => void performLookup(activeCrm.mobile) : undefined}
          />
        ) : (
          <section className="bg-white border border-slate-200 border-dashed rounded-xl px-6 py-14 text-center space-y-2.5">
            <div className="w-11 h-11 rounded-full bg-slate-100 flex items-center justify-center mx-auto">
              <UserSearch className="w-5 h-5 text-slate-400" />
            </div>
            <h2 className="text-sm font-semibold text-slate-900">
              Look up any Padmashree customer
            </h2>
            <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
              Enter a 10-digit mobile number above to view customer balance, order statuses, past quotations, and profile information in structured dashboard cards.
            </p>
          </section>
        )}
      </div>
    </main>
  );
}
