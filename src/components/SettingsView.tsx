import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Edit3,
  Loader2,
  Lock,
  PhoneForwarded,
  Plus,
  Server,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  MobileFallbackEvent,
  MobileFallbackSettings,
  OperatorAuthStatus,
  OperatorRole,
  OperatorSessionInfo,
  OperatorSystemStatus,
  PricingConfig,
  StaffAccountPublic,
  WorkspaceViewId,
} from '../types/agent';

interface SettingsViewProps {
  authStatus: OperatorAuthStatus | null;
  session: OperatorSessionInfo | null;
  authToken: string | null;
  pricing: PricingConfig;
  onChangePricing: (next: PricingConfig) => void;
  onSessionChange: (token: string | null, session: OperatorSessionInfo | null) => void;
  onAuthStatusRefresh: () => Promise<void>;
}

const VIEW_PERMISSIONS: { id: WorkspaceViewId; label: string; desc: string }[] = [
  { id: 'operations', label: 'Live Operations', desc: 'Softphone, Listen-In & Dialpad' },
  { id: 'leads', label: 'Leads & Enquiries', desc: 'CRM leads & follow-ups' },
  { id: 'customers', label: 'Customers', desc: 'Padmashree live customer search' },
  { id: 'studio', label: 'Agent Studio', desc: 'Edit prompts, tools & test voice' },
  { id: 'telecmi', label: 'TeleCMI Phone', desc: 'Cloud phone number setup' },
  { id: 'sip_trunk', label: 'SIP Trunk', desc: 'Asterisk / SBC trunk settings' },
  { id: 'billing', label: 'Usage & Billing', desc: 'INR spend & pricing rates' },
  { id: 'history', label: 'Call Recordings', desc: 'Audio playback & transcripts' },
  { id: 'settings', label: 'Settings', desc: 'Users, permissions & fallback' },
];

const DEFAULT_OPERATOR_VIEWS: WorkspaceViewId[] = ['operations', 'leads', 'customers', 'history'];
const ALL_VIEWS: WorkspaceViewId[] = VIEW_PERMISSIONS.map((v) => v.id);

function toggleViewInList(list: WorkspaceViewId[], id: WorkspaceViewId): WorkspaceViewId[] {
  if (list.includes(id)) {
    const next = list.filter((v) => v !== id);
    return next.length > 0 ? next : [id]; // keep at least one tab checked
  }
  return [...list, id];
}

export function SettingsView({
  authStatus,
  session,
  authToken,
  pricing,
  onChangePricing,
  onSessionChange,
  onAuthStatusRefresh,
}: SettingsViewProps) {
  const [tab, setTab] = useState<'users' | 'fallback' | 'system'>('users');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Claim admin (first-run)
  const [claimUser, setClaimUser] = useState('admin');
  const [claimName, setClaimName] = useState('');
  const [claimPassword, setClaimPassword] = useState('');

  // Staff list & Create/Edit
  const [accounts, setAccounts] = useState<StaffAccountPublic[]>([]);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<OperatorRole>('operator');
  const [newViews, setNewViews] = useState<WorkspaceViewId[]>(DEFAULT_OPERATOR_VIEWS);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editRole, setEditRole] = useState<OperatorRole>('operator');
  const [editViews, setEditViews] = useState<WorkspaceViewId[]>(DEFAULT_OPERATOR_VIEWS);
  const [editActive, setEditActive] = useState(true);
  const [editPassword, setEditPassword] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Fallback & System status
  const [fallback, setFallback] = useState<MobileFallbackSettings | null>(null);
  const [fallbackEvents, setFallbackEvents] = useState<MobileFallbackEvent[]>([]);
  const [systemStatus, setSystemStatus] = useState<OperatorSystemStatus | null>(null);

  const isAuthRequired = Boolean(authStatus?.authRequired);
  const isAdmin = !isAuthRequired || session?.role === 'admin';

  const headers = useCallback((): Record<string, string> => {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) h.Authorization = `Bearer ${authToken}`;
    return h;
  }, [authToken]);

  const loadAccounts = useCallback(async () => {
    if (isAuthRequired && (!authToken || session?.role !== 'admin')) return;
    try {
      const res = await fetch('/api/operator/auth/staff', { headers: headers() });
      if (res.ok) {
        const json = (await res.json()) as { accounts: StaffAccountPublic[] };
        setAccounts(json.accounts || []);
      }
    } catch {
      // ignore transient error
    }
  }, [authToken, headers, isAuthRequired, session?.role]);

  const loadFallback = useCallback(async () => {
    if (isAuthRequired && !authToken) return;
    try {
      const res = await fetch('/api/operator/fallback', { headers: headers() });
      if (res.ok) {
        const json = (await res.json()) as {
          settings: MobileFallbackSettings;
          events: MobileFallbackEvent[];
        };
        setFallback(json.settings);
        setFallbackEvents(json.events || []);
      }
    } catch {
      // ignore
    }
  }, [authToken, headers, isAuthRequired]);

  const loadSystemStatus = useCallback(async () => {
    if (isAuthRequired && (!authToken || session?.role !== 'admin')) return;
    try {
      const res = await fetch('/api/operator/system-status', { headers: headers() });
      if (res.ok) {
        setSystemStatus((await res.json()) as OperatorSystemStatus);
      }
    } catch {
      // ignore
    }
  }, [authToken, headers, isAuthRequired, session?.role]);

  useEffect(() => {
    if (tab === 'users') void loadAccounts();
    else if (tab === 'fallback') void loadFallback();
    else void loadSystemStatus();
  }, [tab, loadAccounts, loadFallback, loadSystemStatus]);

  const handleClaimAdmin = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await fetch('/api/operator/auth/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: claimUser.trim() || 'admin',
          displayName: claimName.trim() || 'Admin',
          password: claimPassword,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        token?: string;
        session?: OperatorSessionInfo;
      };
      if (!res.ok || !json.token || !json.session) {
        setError(json.error || 'Could not enable login.');
        return;
      }
      onSessionChange(json.token, json.session);
      setClaimPassword('');
      await onAuthStatusRefresh();
      await loadAccounts();
      setNotice('Login enabled! Your Admin account is active and the dashboard is now protected.');
    } catch {
      setError('Network error while enabling login.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateUser = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await fetch('/api/operator/auth/staff', {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          username: newUsername,
          displayName: newDisplayName,
          password: newPassword,
          role: newRole,
          allowedViews: newRole === 'admin' ? ALL_VIEWS : newViews,
          active: true,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        account?: StaffAccountPublic;
      };
      if (!res.ok || !json.account) {
        setError(json.error || 'Could not create user.');
        return;
      }
      setAccounts((prev) => [...prev, json.account!]);
      setShowAddForm(false);
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      setNewRole('operator');
      setNewViews(DEFAULT_OPERATOR_VIEWS);
      await onAuthStatusRefresh();
      setNotice(`Created user @${json.account.username} (${json.account.role}).`);
    } catch {
      setError('Network error while creating user.');
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (acc: StaffAccountPublic) => {
    setEditingId(acc.id);
    setEditDisplayName(acc.displayName);
    setEditRole(acc.role);
    setEditViews(acc.allowedViews);
    setEditActive(acc.active);
    setEditPassword('');
    setError(null);
    setNotice(null);
  };

  const handleSaveEdit = async (id: string) => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/operator/auth/staff/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: headers(),
        body: JSON.stringify({
          displayName: editDisplayName,
          role: editRole,
          allowedViews: editRole === 'admin' ? ALL_VIEWS : editViews,
          active: editActive,
          password: editPassword || undefined,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        account?: StaffAccountPublic;
      };
      if (!res.ok || !json.account) {
        setError(json.error || 'Could not update user.');
        return;
      }
      setAccounts((prev) => prev.map((a) => (a.id === id ? json.account! : a)));
      setEditingId(null);
      setEditPassword('');
      setNotice(`Updated access for @${json.account.username}.`);
    } catch {
      setError('Network error while updating user.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteUser = async (id: string) => {
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/operator/auth/staff/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: headers(),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error || 'Could not delete user.');
        return;
      }
      setAccounts((prev) => prev.filter((a) => a.id !== id));
      setConfirmDeleteId(null);
      await onAuthStatusRefresh();
      setNotice('User removed and any active sessions revoked immediately.');
    } catch {
      setError('Network error while removing user.');
    }
  };

  const handleSaveFallback = async () => {
    if (!fallback) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await fetch('/api/operator/fallback', {
        method: 'PUT',
        headers: headers(),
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
      setError('Network error while saving fallback settings.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F8F9FA]">
      <div className="max-w-5xl mx-auto px-4 sm:px-8 py-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Settings</h2>
            <p className="text-sm text-slate-500 mt-0.5">
              Manage team accounts, per-tab user access, mobile fallback rules, and server health.
            </p>
          </div>
          <div className="inline-flex p-1 bg-white border border-slate-200 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setTab('users');
                setError(null);
                setNotice(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'users'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Users &amp; Access
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('fallback');
                setError(null);
                setNotice(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'fallback'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <PhoneForwarded className="w-3.5 h-3.5" />
              Mobile Fallback
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('system');
                setError(null);
                setNotice(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'system'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Server className="w-3.5 h-3.5" />
              General &amp; Security
            </button>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>{notice}</span>
          </div>
        )}

        {/* TAB 1: USERS & ACCESS */}
        {tab === 'users' && (
          <div className="space-y-5">
            {authStatus?.canClaimAdmin && (
              <section className="bg-white border border-blue-200 rounded-lg p-6 space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-blue-50 text-[#2563EB] flex items-center justify-center shrink-0">
                    <Lock className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Enable Login Page &amp; Create First Admin Account
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Login protection is currently open. Create your Admin account below to lock the workspace behind the Login page and manage individual user access.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    value={claimUser}
                    onChange={(e) => setClaimUser(e.target.value)}
                    placeholder="Admin username"
                    className="px-3 py-2 text-xs rounded-md border border-slate-200 bg-white text-slate-900"
                  />
                  <input
                    type="text"
                    value={claimName}
                    onChange={(e) => setClaimName(e.target.value)}
                    placeholder="Display name (e.g. Damu)"
                    className="px-3 py-2 text-xs rounded-md border border-slate-200 bg-white text-slate-900"
                  />
                  <input
                    type="password"
                    value={claimPassword}
                    onChange={(e) => setClaimPassword(e.target.value)}
                    placeholder="Password (8+ chars)"
                    className="px-3 py-2 text-xs rounded-md border border-slate-200 bg-white text-slate-900"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleClaimAdmin()}
                  disabled={busy || claimPassword.length < 8}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                >
                  {busy ? 'Enabling...' : 'Enable Login & Claim Admin'}
                </button>
              </section>
            )}

            {isAdmin && (
              <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Team Accounts &amp; Tab Permissions ({accounts.length})
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Control who can sign in and which tabs each user can access.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddForm((v) => !v);
                      setError(null);
                      setNotice(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 whitespace-nowrap"
                  >
                    {showAddForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                    {showAddForm ? 'Cancel' : 'Add User'}
                  </button>
                </div>

                {showAddForm && (
                  <div className="px-6 py-5 bg-[#F8F9FA] border-b border-slate-200 space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                      <label className="space-y-1">
                        <span className="text-[11px] font-medium text-slate-600">Username</span>
                        <input
                          type="text"
                          value={newUsername}
                          onChange={(e) => setNewUsername(e.target.value)}
                          placeholder="e.g. karthik"
                          className="w-full px-3 py-2 text-xs rounded-md border border-slate-200 bg-white text-slate-900"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] font-medium text-slate-600">Display Name</span>
                        <input
                          type="text"
                          value={newDisplayName}
                          onChange={(e) => setNewDisplayName(e.target.value)}
                          placeholder="e.g. Karthik S"
                          className="w-full px-3 py-2 text-xs rounded-md border border-slate-200 bg-white text-slate-900"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] font-medium text-slate-600">Password</span>
                        <input
                          type="password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="8+ characters"
                          className="w-full px-3 py-2 text-xs rounded-md border border-slate-200 bg-white text-slate-900"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] font-medium text-slate-600">Role</span>
                        <select
                          value={newRole}
                          onChange={(e) => {
                            const r = e.target.value as OperatorRole;
                            setNewRole(r);
                            setNewViews(r === 'admin' ? ALL_VIEWS : DEFAULT_OPERATOR_VIEWS);
                          }}
                          className="w-full px-3 py-2 text-xs rounded-md border border-slate-200 bg-white text-slate-900"
                        >
                          <option value="operator">Operator (Custom Tabs)</option>
                          <option value="admin">Admin (All Tabs)</option>
                        </select>
                      </label>
                    </div>

                    {newRole !== 'admin' && (
                      <div className="space-y-2">
                        <span className="text-[11px] font-medium text-slate-600">
                          Allowed Navigation Tabs
                        </span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                          {VIEW_PERMISSIONS.map((perm) => {
                            const checked = newViews.includes(perm.id);
                            return (
                              <label
                                key={perm.id}
                                className={`flex items-start gap-2 p-2.5 rounded-md border cursor-pointer transition-colors ${
                                  checked
                                    ? 'bg-blue-50/60 border-blue-200'
                                    : 'bg-white border-slate-200 hover:bg-slate-50'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setNewViews((prev) => toggleViewInList(prev, perm.id))
                                  }
                                  className="mt-0.5 accent-[#2563EB]"
                                />
                                <span className="min-w-0">
                                  <span className="block text-xs font-medium text-slate-900">
                                    {perm.label}
                                  </span>
                                  <span className="block text-[10px] text-slate-500">
                                    {perm.desc}
                                  </span>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCreateUser()}
                        disabled={busy || newUsername.trim().length < 3 || newPassword.length < 8}
                        className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                      >
                        {busy ? 'Creating...' : 'Create User Account'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowAddForm(false)}
                        className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {accounts.length === 0 ? (
                  <div className="px-6 py-10 text-center text-xs text-slate-500">
                    No named user accounts yet.{' '}
                    {authStatus?.envAdminConfigured
                      ? 'You are signed in via OPERATOR_ADMIN_PASSCODE — click Add User to create staff accounts.'
                      : 'Enable login above or click Add User to create your first team account.'}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {accounts.map((acc) => {
                      const isEditing = editingId === acc.id;
                      const isSelf = session?.userId === acc.id;
                      return (
                        <div key={acc.id} className="px-6 py-4 space-y-3">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold text-slate-900">
                                  {acc.displayName}
                                </span>
                                <span className="text-xs font-mono text-slate-500">
                                  @{acc.username}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                                    acc.role === 'admin'
                                      ? 'bg-slate-900 text-white'
                                      : 'bg-blue-50 text-[#2563EB] border border-blue-200'
                                  }`}
                                >
                                  {acc.role}
                                </span>
                                {!acc.active && (
                                  <span className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase bg-red-50 text-[#DC2626] border border-red-200">
                                    Disabled
                                  </span>
                                )}
                                {isSelf && (
                                  <span className="text-[11px] text-emerald-700 font-medium">
                                    (You)
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-600">
                                {acc.role === 'admin' ? (
                                  <span>Full access to all 8 tabs</span>
                                ) : (
                                  acc.allowedViews.map((v) => {
                                    const label =
                                      VIEW_PERMISSIONS.find((p) => p.id === v)?.label || v;
                                    return (
                                      <span
                                        key={v}
                                        className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700"
                                      >
                                        {label}
                                      </span>
                                    );
                                  })
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {confirmDeleteId === acc.id ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="px-2.5 py-1 text-xs rounded border border-slate-200 bg-white text-slate-700"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteUser(acc.id)}
                                    className="px-2.5 py-1 text-xs font-medium rounded bg-[#DC2626] text-white hover:bg-red-700"
                                  >
                                    Confirm Delete
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      isEditing ? setEditingId(null) : startEdit(acc)
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                    {isEditing ? 'Close' : 'Edit'}
                                  </button>
                                  {!isSelf && (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(acc.id)}
                                      aria-label={`Delete ${acc.displayName}`}
                                      className="p-1.5 rounded-md border border-slate-200 text-slate-400 hover:text-[#DC2626] hover:border-red-200 hover:bg-red-50"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </div>

                          {isEditing && (
                            <div className="p-4 rounded-lg bg-[#F8F9FA] border border-slate-200 space-y-3">
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <label className="space-y-1">
                                  <span className="text-[11px] font-medium text-slate-600">
                                    Display Name
                                  </span>
                                  <input
                                    type="text"
                                    value={editDisplayName}
                                    onChange={(e) => setEditDisplayName(e.target.value)}
                                    className="w-full px-3 py-1.5 text-xs rounded border border-slate-200 bg-white text-slate-900"
                                  />
                                </label>
                                <label className="space-y-1">
                                  <span className="text-[11px] font-medium text-slate-600">
                                    Role
                                  </span>
                                  <select
                                    value={editRole}
                                    disabled={isSelf}
                                    onChange={(e) => {
                                      const r = e.target.value as OperatorRole;
                                      setEditRole(r);
                                      setEditViews(r === 'admin' ? ALL_VIEWS : editViews);
                                    }}
                                    className="w-full px-3 py-1.5 text-xs rounded border border-slate-200 bg-white text-slate-900 disabled:bg-slate-100"
                                  >
                                    <option value="operator">Operator (Custom Tabs)</option>
                                    <option value="admin">Admin (All Tabs)</option>
                                  </select>
                                </label>
                                <label className="space-y-1">
                                  <span className="text-[11px] font-medium text-slate-600">
                                    Reset Password (optional)
                                  </span>
                                  <input
                                    type="password"
                                    value={editPassword}
                                    onChange={(e) => setEditPassword(e.target.value)}
                                    placeholder="Leave blank to keep"
                                    className="w-full px-3 py-1.5 text-xs rounded border border-slate-200 bg-white text-slate-900"
                                  />
                                </label>
                              </div>

                              {editRole !== 'admin' && (
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                                  {VIEW_PERMISSIONS.map((perm) => {
                                    const checked = editViews.includes(perm.id);
                                    return (
                                      <label
                                        key={perm.id}
                                        className={`flex items-center gap-2 p-2 rounded border text-xs cursor-pointer ${
                                          checked
                                            ? 'bg-blue-50/70 border-blue-200 text-slate-900'
                                            : 'bg-white border-slate-200 text-slate-600'
                                        }`}
                                      >
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={() =>
                                            setEditViews((prev) =>
                                              toggleViewInList(prev, perm.id)
                                            )
                                          }
                                          className="accent-[#2563EB]"
                                        />
                                        <span>{perm.label}</span>
                                      </label>
                                    );
                                  })}
                                </div>
                              )}

                              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                                <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                                  <input
                                    type="checkbox"
                                    checked={editActive}
                                    disabled={isSelf}
                                    onChange={(e) => setEditActive(e.target.checked)}
                                    className="accent-[#2563EB]"
                                  />
                                  Account active (uncheck to suspend sign-in immediately)
                                </label>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setEditingId(null)}
                                    className="px-3 py-1.5 text-xs rounded border border-slate-200 bg-white text-slate-700"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleSaveEdit(acc.id)}
                                    disabled={busy}
                                    className="inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-semibold rounded bg-[#2563EB] text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                    Save Changes
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
          </div>
        )}

        {/* TAB 2: MOBILE FALLBACK */}
        {tab === 'fallback' && (
          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
            {!fallback ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading mobile fallback settings...
              </div>
            ) : (
              <>
                <label className="flex items-center justify-between gap-4 p-4 rounded-lg border border-slate-200 bg-[#F8F9FA]">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      Enable Mobile Fallback Alerts
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Automatically flag urgent mobile callbacks when transfer requests go unanswered in the browser.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={fallback.enabled}
                    disabled={!isAdmin}
                    onChange={(e) => setFallback({ ...fallback, enabled: e.target.checked })}
                    className="w-4 h-4 accent-[#2563EB]"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-700">
                      Fallback Mobile Number
                    </span>
                    <input
                      type="tel"
                      value={fallback.fallbackPhone}
                      disabled={!isAdmin}
                      onChange={(e) =>
                        setFallback({
                          ...fallback,
                          fallbackPhone: e.target.value.replace(/\D/g, '').slice(0, 15),
                        })
                      }
                      placeholder="919876543210"
                      className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-200 text-slate-900 disabled:bg-slate-50"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-700">
                      Wait Before Escalating (seconds)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={120}
                      value={fallback.timeoutSeconds}
                      disabled={!isAdmin}
                      onChange={(e) =>
                        setFallback({
                          ...fallback,
                          timeoutSeconds: Number(e.target.value) || 0,
                        })
                      }
                      className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-200 text-slate-900 disabled:bg-slate-50"
                    />
                  </label>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={fallback.ringDashboardFirst}
                    disabled={!isAdmin}
                    onChange={(e) =>
                      setFallback({ ...fallback, ringDashboardFirst: e.target.checked })
                    }
                    className="accent-[#2563EB]"
                  />
                  Alert open browser dashboards first before escalating to mobile fallback
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-700">
                    After-Hours / Busy Message
                  </span>
                  <textarea
                    rows={3}
                    value={fallback.afterHoursMessage}
                    disabled={!isAdmin}
                    onChange={(e) =>
                      setFallback({ ...fallback, afterHoursMessage: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs rounded-md border border-slate-200 text-slate-900 disabled:bg-slate-50"
                  />
                </label>

                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => void handleSaveFallback()}
                    disabled={busy}
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                  >
                    {busy ? 'Saving...' : 'Save Mobile Fallback Settings'}
                  </button>
                )}

                <div className="pt-4 border-t border-slate-200 space-y-2.5">
                  <div className="text-xs font-semibold text-slate-900">
                    Recent Escalated Callbacks ({fallbackEvents.length})
                  </div>
                  {fallbackEvents.length === 0 ? (
                    <p className="text-xs text-slate-400">
                      No unanswered transfer escalations recorded yet.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {fallbackEvents.map((ev) => (
                        <div
                          key={ev.id}
                          className="p-3 rounded-md border border-amber-200 bg-amber-50 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">
                              {ev.callerName
                                ? `${ev.callerName} (${ev.callerPhone})`
                                : ev.callerPhone}
                            </div>
                            <div className="text-amber-900 truncate">{ev.detail}</div>
                          </div>
                          <a
                            href={`tel:+${ev.callerPhone.replace(/\D/g, '')}`}
                            className="px-3 py-1.5 rounded bg-slate-900 text-white font-medium whitespace-nowrap shrink-0"
                          >
                            Call Back
                          </a>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        )}

        {/* TAB 3: GENERAL & SECURITY */}
        {tab === 'system' && (
          <div className="space-y-5">
            <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#2563EB]" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Server Environment &amp; SSL Readiness
                </h3>
              </div>
              <p className="text-xs text-slate-500">
                Read-only checks from your server environment. Secret values are never displayed or edited in the browser.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                {[
                  {
                    label: 'HTTPS / SSL',
                    ok: Boolean(
                      systemStatus?.httpsDetected || window.location.protocol === 'https:'
                    ),
                    detail: 'Required for browser mic access',
                  },
                  {
                    label: 'Gemini Live API Key',
                    ok: Boolean(systemStatus?.geminiKeySet),
                    detail: 'GEMINI_API_KEY',
                  },
                  {
                    label: 'Padmashree CRM Secret',
                    ok: Boolean(systemStatus?.crmKeySet),
                    detail: 'EXT_API_PADMASHREE_CRM_KEY',
                  },
                  {
                    label: 'TeleCMI Cloud Line',
                    ok: Boolean(systemStatus?.telecmiConfigured),
                    detail: 'TELECMI_APP_ID / SECRET',
                  },
                  {
                    label: 'SIP Bridge Auth Token',
                    ok: Boolean(systemStatus?.sipBridgeTokenSet),
                    detail: 'SIP_BRIDGE_TOKEN',
                  },
                  {
                    label: 'Env Admin Passcode Override',
                    ok: Boolean(systemStatus?.envAdminPasscodeSet),
                    detail: 'OPERATOR_ADMIN_PASSCODE',
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="p-3 rounded-lg border border-slate-200 bg-[#F8F9FA] flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">{item.label}</div>
                      <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                        {item.detail}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase shrink-0 ${
                        item.ok
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {item.ok ? 'Set' : 'Not set'}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Currency &amp; Call Rate Defaults
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Used across Live Operations, Call Recordings, and Usage &amp; Billing calculations.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">USD to INR Exchange Rate</span>
                  <input
                    type="number"
                    step="0.1"
                    min="1"
                    value={pricing.usdToInr}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (val > 0) onChangePricing({ ...pricing, usdToInr: val });
                    }}
                    className="w-full px-3 py-2 rounded-md border border-slate-200 font-mono text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">
                    TeleCMI Phone Rate (INR / min)
                  </span>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={pricing.telecmiPerMinInr}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (val >= 0) onChangePricing({ ...pricing, telecmiPerMinInr: val });
                    }}
                    className="w-full px-3 py-2 rounded-md border border-slate-200 font-mono text-slate-900"
                  />
                </label>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
