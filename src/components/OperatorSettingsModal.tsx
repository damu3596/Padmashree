import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Lock,
  LogOut,
  PhoneForwarded,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  MobileFallbackEvent,
  MobileFallbackSettings,
  OperatorAuthStatus,
  OperatorRole,
  OperatorSessionInfo,
  StaffAccountPublic,
} from '../types/agent';

interface OperatorSettingsModalProps {
  initialTab: 'fallback' | 'access';
  authStatus: OperatorAuthStatus | null;
  session: OperatorSessionInfo | null;
  authToken: string | null;
  onSessionChange: (token: string | null, session: OperatorSessionInfo | null) => void;
  onAuthStatusRefresh: () => Promise<void>;
  onClose: () => void;
}

export function OperatorSettingsModal({
  initialTab,
  authStatus,
  session,
  authToken,
  onSessionChange,
  onAuthStatusRefresh,
  onClose,
}: OperatorSettingsModalProps) {
  const [tab, setTab] = useState<'fallback' | 'access'>(initialTab);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Mobile fallback state
  const [fallback, setFallback] = useState<MobileFallbackSettings | null>(null);
  const [fallbackEvents, setFallbackEvents] = useState<MobileFallbackEvent[]>([]);
  const [fallbackLoading, setFallbackLoading] = useState(false);

  // Auth / Claim / Staff state
  const [loginUsername, setLoginUsername] = useState('admin');
  const [loginDisplayName, setLoginDisplayName] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [staffAccounts, setStaffAccounts] = useState<StaffAccountPublic[]>([]);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<OperatorRole>('operator');

  const isAuthRequired = Boolean(authStatus?.authRequired);
  const canAdminEdit = !isAuthRequired || session?.role === 'admin';
  const authHeaders = useCallback((): Record<string, string> => {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) h.Authorization = `Bearer ${authToken}`;
    return h;
  }, [authToken]);

  const loadFallback = useCallback(async () => {
    if (isAuthRequired && !authToken) return;
    setFallbackLoading(true);
    try {
      const res = await fetch('/api/operator/fallback', { headers: authHeaders() });
      if (res.ok) {
        const json = (await res.json()) as {
          settings: MobileFallbackSettings;
          events: MobileFallbackEvent[];
        };
        setFallback(json.settings);
        setFallbackEvents(json.events || []);
      }
    } catch {
      // ignore transient error
    } finally {
      setFallbackLoading(false);
    }
  }, [authHeaders, authToken, isAuthRequired]);

  const loadStaff = useCallback(async () => {
    if (isAuthRequired && (!authToken || session?.role !== 'admin')) return;
    try {
      const res = await fetch('/api/operator/auth/staff', { headers: authHeaders() });
      if (res.ok) {
        const json = (await res.json()) as { accounts: StaffAccountPublic[] };
        setStaffAccounts(json.accounts || []);
      }
    } catch {
      // ignore
    }
  }, [authHeaders, authToken, isAuthRequired, session?.role]);

  useEffect(() => {
    if (tab === 'fallback') {
      void loadFallback();
    } else {
      void loadStaff();
    }
  }, [tab, loadFallback, loadStaff]);

  const handleSaveFallback = async () => {
    if (!fallback) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await fetch('/api/operator/fallback', {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify(fallback),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        settings?: MobileFallbackSettings;
        events?: MobileFallbackEvent[];
      };
      if (!res.ok) {
        setError(json.error || 'Could not save mobile fallback settings.');
        return;
      }
      if (json.settings) setFallback(json.settings);
      if (json.events) setFallbackEvents(json.events);
      setNotice('Mobile fallback settings saved.');
    } catch {
      setError('Network error while saving settings.');
    } finally {
      setBusy(false);
    }
  };

  const handleClaimAdmin = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await fetch('/api/operator/auth/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: loginUsername,
          displayName: loginDisplayName || 'Admin',
          password: loginPassword,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        token?: string;
        session?: OperatorSessionInfo;
      };
      if (!res.ok || !json.token || !json.session) {
        setError(json.error || 'Unable to enable staff login.');
        return;
      }
      onSessionChange(json.token, json.session);
      setLoginPassword('');
      await onAuthStatusRefresh();
      setNotice('Staff login enabled! You are signed in as Admin for this session.');
    } catch {
      setError('Network error while enabling staff login.');
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await fetch('/api/operator/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: loginUsername,
          displayName: loginDisplayName || undefined,
          password: loginPassword,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        token?: string;
        session?: OperatorSessionInfo;
      };
      if (!res.ok || !json.token || !json.session) {
        setError(json.error || 'Invalid credentials.');
        return;
      }
      onSessionChange(json.token, json.session);
      setLoginPassword('');
      setNotice(`Signed in as ${json.session.displayName} (${json.session.role}).`);
    } catch {
      setError('Network error while signing in.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddStaff = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await fetch('/api/operator/auth/staff', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          username: newUsername,
          displayName: newDisplayName,
          password: newPassword,
          role: newRole,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        account?: StaffAccountPublic;
      };
      if (!res.ok || !json.account) {
        setError(json.error || 'Could not add staff operator.');
        return;
      }
      setStaffAccounts((prev) => [...prev, json.account!]);
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      setNewRole('operator');
      await onAuthStatusRefresh();
      setNotice(`Added ${json.account.displayName} (${json.account.role}).`);
    } catch {
      setError('Network error while adding staff account.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteStaff = async (id: string) => {
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/operator/auth/staff/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error || 'Could not remove staff account.');
        return;
      }
      setStaffAccounts((prev) => prev.filter((a) => a.id !== id));
      await onAuthStatusRefresh();
      setNotice('Staff account removed and any active sessions revoked.');
    } catch {
      setError('Network error while removing staff account.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Operator settings"
    >
      <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-xl max-h-[88vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#2563EB]" />
            <h3 className="text-sm font-semibold text-slate-900">
              Softphone &amp; Operator Settings
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3 border-b border-slate-200 flex gap-4">
          <button
            type="button"
            onClick={() => {
              setTab('fallback');
              setError(null);
              setNotice(null);
            }}
            className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors inline-flex items-center gap-1.5 ${
              tab === 'fallback'
                ? 'border-[#2563EB] text-[#2563EB]'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <PhoneForwarded className="w-3.5 h-3.5" />
            Mobile Fallback
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('access');
              setError(null);
              setNotice(null);
            }}
            className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors inline-flex items-center gap-1.5 ${
              tab === 'access'
                ? 'border-[#2563EB] text-[#2563EB]'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Staff Access &amp; Sign-In
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {error && (
            <div className="p-2.5 rounded-md bg-red-50 border border-red-200 text-red-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="p-2.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <span>{notice}</span>
            </div>
          )}

          {tab === 'fallback' ? (
            isAuthRequired && !session ? (
              <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 space-y-2">
                <p className="font-semibold">Sign in required</p>
                <p>Switch to the Staff Access tab to sign in and manage mobile fallback rules.</p>
              </div>
            ) : fallbackLoading && !fallback ? (
              <div className="py-10 flex items-center justify-center text-slate-500 gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading fallback settings...
              </div>
            ) : fallback ? (
              <div className="space-y-4">
                <label className="flex items-center justify-between gap-3 p-3 rounded-lg border border-slate-200 bg-[#F8F9FA]">
                  <div>
                    <div className="font-semibold text-slate-900">Enable Mobile Fallback</div>
                    <div className="text-slate-500 mt-0.5">
                      Flag urgent mobile callbacks when no browser operator answers a transfer.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={fallback.enabled}
                    disabled={!canAdminEdit}
                    onChange={(e) => setFallback({ ...fallback, enabled: e.target.checked })}
                    className="w-4 h-4 accent-[#2563EB]"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Fallback Mobile Number</span>
                    <input
                      type="tel"
                      value={fallback.fallbackPhone}
                      disabled={!canAdminEdit}
                      onChange={(e) =>
                        setFallback({
                          ...fallback,
                          fallbackPhone: e.target.value.replace(/\D/g, '').slice(0, 15),
                        })
                      }
                      placeholder="919876543210"
                      className="w-full px-3 py-2 rounded-md border border-slate-200 font-mono text-slate-900 disabled:bg-slate-50"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Wait Before Fallback (sec)</span>
                    <input
                      type="number"
                      min={0}
                      max={120}
                      value={fallback.timeoutSeconds}
                      disabled={!canAdminEdit}
                      onChange={(e) =>
                        setFallback({
                          ...fallback,
                          timeoutSeconds: Number(e.target.value) || 0,
                        })
                      }
                      className="w-full px-3 py-2 rounded-md border border-slate-200 font-mono text-slate-900 disabled:bg-slate-50"
                    />
                  </label>
                </div>

                <label className="flex items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={fallback.ringDashboardFirst}
                    disabled={!canAdminEdit}
                    onChange={(e) =>
                      setFallback({ ...fallback, ringDashboardFirst: e.target.checked })
                    }
                    className="w-3.5 h-3.5 accent-[#2563EB]"
                  />
                  Alert browser dashboard first before escalating to mobile fallback
                </label>

                <label className="block space-y-1">
                  <span className="font-medium text-slate-700">After-Hours / Busy Message</span>
                  <textarea
                    rows={2}
                    value={fallback.afterHoursMessage}
                    disabled={!canAdminEdit}
                    onChange={(e) =>
                      setFallback({ ...fallback, afterHoursMessage: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-md border border-slate-200 text-slate-900 disabled:bg-slate-50"
                  />
                </label>

                {canAdminEdit && (
                  <button
                    type="button"
                    onClick={() => void handleSaveFallback()}
                    disabled={busy}
                    className="px-4 py-2 rounded-lg bg-[#2563EB] text-white font-semibold hover:bg-[#1D4ED8] disabled:opacity-50"
                  >
                    {busy ? 'Saving...' : 'Save Fallback Settings'}
                  </button>
                )}

                <div className="pt-2 border-t border-slate-200 space-y-2">
                  <div className="font-semibold text-slate-800">
                    Recent Mobile Fallback Alerts ({fallbackEvents.length})
                  </div>
                  {fallbackEvents.length === 0 ? (
                    <p className="text-slate-400">
                      No unanswered transfer escalations yet.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-40 overflow-y-auto">
                      {fallbackEvents.map((ev) => (
                        <div
                          key={ev.id}
                          className="p-2.5 rounded-md border border-amber-200 bg-amber-50 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">
                              {ev.callerName ? `${ev.callerName} (${ev.callerPhone})` : ev.callerPhone}
                            </div>
                            <div className="text-amber-900 truncate">{ev.detail}</div>
                          </div>
                          <a
                            href={`tel:+${ev.callerPhone.replace(/\D/g, '')}`}
                            className="px-2.5 py-1 rounded bg-slate-900 text-white font-medium whitespace-nowrap shrink-0"
                          >
                            Call Back
                          </a>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : null
          ) : (
            <div className="space-y-4">
              {/* Current session banner */}
              {session ? (
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-emerald-950">
                      Signed in as {session.displayName}{' '}
                      <span className="font-mono text-[11px] text-emerald-800">
                        ({session.role})
                      </span>
                    </div>
                    <div className="text-emerald-800">
                      Session token is kept in memory only and cleared on page refresh or sign-out.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onSessionChange(null, null);
                      setNotice('Signed out.');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-emerald-300 bg-white text-emerald-900 hover:bg-emerald-100 shrink-0"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                </div>
              ) : authStatus?.canClaimAdmin ? (
                <div className="p-4 rounded-lg bg-[#F8F9FA] border border-slate-200 space-y-3">
                  <div className="flex items-start gap-2">
                    <Lock className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold text-slate-900">
                        Open Access (Optional Staff Login Not Enabled Yet)
                      </div>
                      <p className="text-slate-600 mt-0.5">
                        Create your first Admin account below (or set{' '}
                        <code className="font-mono text-[11px] bg-slate-200 px-1 rounded">
                          OPERATOR_ADMIN_PASSCODE
                        </code>{' '}
                        on your VPS) before sharing this dashboard with staff.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={loginUsername}
                      onChange={(e) => setLoginUsername(e.target.value)}
                      placeholder="Admin username (e.g. admin)"
                      className="px-3 py-2 rounded-md border border-slate-200 bg-white text-slate-900"
                    />
                    <input
                      type="text"
                      value={loginDisplayName}
                      onChange={(e) => setLoginDisplayName(e.target.value)}
                      placeholder="Display name (e.g. Damu)"
                      className="px-3 py-2 rounded-md border border-slate-200 bg-white text-slate-900"
                    />
                  </div>
                  <input
                    type="password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Choose admin password (8+ characters)"
                    className="w-full px-3 py-2 rounded-md border border-slate-200 bg-white text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => void handleClaimAdmin()}
                    disabled={busy || loginPassword.length < 8}
                    className="px-4 py-2 rounded-lg bg-[#2563EB] text-white font-semibold hover:bg-[#1D4ED8] disabled:opacity-50"
                  >
                    {busy ? 'Enabling...' : 'Enable Staff Login & Claim Admin'}
                  </button>
                </div>
              ) : (
                <div className="p-4 rounded-lg bg-[#F8F9FA] border border-slate-200 space-y-3">
                  <div className="font-semibold text-slate-900">Sign In as Staff Operator</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={loginUsername}
                      onChange={(e) => setLoginUsername(e.target.value)}
                      placeholder="Username (or admin)"
                      className="px-3 py-2 rounded-md border border-slate-200 bg-white text-slate-900"
                    />
                    <input
                      type="password"
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="Password / passcode"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleLogin();
                      }}
                      className="px-3 py-2 rounded-md border border-slate-200 bg-white text-slate-900"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleLogin()}
                    disabled={busy || !loginPassword}
                    className="px-4 py-2 rounded-lg bg-[#2563EB] text-white font-semibold hover:bg-[#1D4ED8] disabled:opacity-50"
                  >
                    {busy ? 'Signing in...' : 'Sign In'}
                  </button>
                </div>
              )}

              {/* Staff account directory (visible to Admins when auth is active) */}
              {isAuthRequired && session?.role === 'admin' && (
                <div className="pt-2 border-t border-slate-200 space-y-3">
                  <div className="font-semibold text-slate-900">
                    Staff Operator Accounts ({staffAccounts.length})
                  </div>

                  <div className="space-y-1.5">
                    {staffAccounts.map((acc) => (
                      <div
                        key={acc.id}
                        className="px-3 py-2 rounded-md border border-slate-200 bg-white flex items-center justify-between gap-2"
                      >
                        <div>
                          <span className="font-semibold text-slate-900">{acc.displayName}</span>{' '}
                          <span className="font-mono text-slate-500">@{acc.username}</span>{' '}
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] uppercase font-semibold">
                            {acc.role}
                          </span>
                        </div>
                        {acc.id !== session.userId && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteStaff(acc.id)}
                            aria-label={`Remove ${acc.displayName}`}
                            className="p-1 text-slate-400 hover:text-[#DC2626]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="p-3 rounded-lg bg-[#F8F9FA] border border-slate-200 space-y-2.5">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                      <UserPlus className="w-3.5 h-3.5" />
                      Add Staff Member
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={newUsername}
                        onChange={(e) => setNewUsername(e.target.value)}
                        placeholder="Username (e.g. karthik)"
                        className="px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                      />
                      <input
                        type="text"
                        value={newDisplayName}
                        onChange={(e) => setNewDisplayName(e.target.value)}
                        placeholder="Display name"
                        className="px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        type="password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Password (8+ chars)"
                        className="col-span-2 px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                      />
                      <select
                        value={newRole}
                        onChange={(e) => setNewRole(e.target.value as OperatorRole)}
                        className="px-2 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                      >
                        <option value="operator">Operator</option>
                        <option value="admin">Admin</option>
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleAddStaff()}
                      disabled={busy || newUsername.trim().length < 3 || newPassword.length < 8}
                      className="px-3 py-1.5 rounded-md bg-slate-900 text-white font-medium hover:bg-slate-800 disabled:opacity-50"
                    >
                      Add Account
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
