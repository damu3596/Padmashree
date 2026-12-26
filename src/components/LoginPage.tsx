import { useState } from 'react';
import {
  AlertCircle,
  Eye,
  EyeOff,
  Headphones,
  Loader2,
  Lock,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { OperatorAuthStatus, OperatorSessionInfo } from '../types/agent';

interface LoginPageProps {
  authStatus: OperatorAuthStatus;
  onAuthenticated: (token: string, session: OperatorSessionInfo) => void;
  onContinueUnclaimed?: () => void;
}

export function LoginPage({
  authStatus,
  onAuthenticated,
  onContinueUnclaimed,
}: LoginPageProps) {
  const isClaimMode = authStatus.canClaimAdmin;
  const [username, setUsername] = useState(isClaimMode ? 'admin' : '');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isClaimMode) {
      if (username.trim().length < 3) {
        setError('Username must be at least 3 characters.');
        return;
      }
      if (password.length < 8) {
        setError('Choose a password with at least 8 characters.');
        return;
      }
    } else if (!password) {
      setError('Enter your password or admin passcode.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = isClaimMode ? '/api/operator/auth/claim' : '/api/operator/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.trim() || 'admin',
          displayName: displayName.trim() || undefined,
          password,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        token?: string;
        session?: OperatorSessionInfo;
      };
      if (!res.ok || !json.token || !json.session) {
        setError(json.error || (isClaimMode ? 'Unable to create admin account.' : 'Invalid username or password.'));
        return;
      }
      setPassword('');
      onAuthenticated(json.token, json.session);
    } catch {
      setError('Unable to reach server. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#F8F9FA] flex">
      {/* Left Brand / Capability Column */}
      <div className="hidden lg:flex lg:w-[46%] bg-slate-900 text-white flex-col justify-between p-12 relative overflow-hidden">
        <div
          aria-hidden="true"
          className="absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              'linear-gradient(to right, #ffffff 1px, transparent 1px), linear-gradient(to bottom, #ffffff 1px, transparent 1px)',
            backgroundSize: '40px 40px',
          }}
        />
        <div className="relative z-10">
          <div className="text-2xl font-bold tracking-tight font-[family-name:var(--font-display)]">
            Cadence
          </div>
          <p className="text-sm text-slate-400 mt-1">
            AI Voice Agent Studio &amp; Live Telephony Console
          </p>
        </div>

        <div className="relative z-10 space-y-6 max-w-md">
          <h1 className="text-3xl font-semibold leading-tight tracking-tight">
            Manage live calls, AI agents, and team access in one workspace.
          </h1>
          <div className="space-y-4 pt-2">
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center shrink-0">
                <Headphones className="w-4 h-4 text-blue-400" />
              </div>
              <div>
                <div className="text-sm font-medium text-white">Live Softphone &amp; Listen-In</div>
                <div className="text-xs text-slate-400 mt-0.5">
                  Answer transfers from your browser, monitor silently, or hand calls back to AI.
                </div>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center shrink-0">
                <Users className="w-4 h-4 text-emerald-400" />
              </div>
              <div>
                <div className="text-sm font-medium text-white">Role &amp; Tab-Based Access</div>
                <div className="text-xs text-slate-400 mt-0.5">
                  Choose exactly which workspace tabs each staff member can view and operate.
                </div>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4 text-amber-400" />
              </div>
              <div>
                <div className="text-sm font-medium text-white">Server-Verified Security</div>
                <div className="text-xs text-slate-400 mt-0.5">
                  Passwords are hashed on the server and session tokens stay in memory only.
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="relative z-10 text-xs text-slate-500">
          Sri Padmavathi Press · Padmashree Graphics
        </div>
      </div>

      {/* Right Sign-In Card */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md space-y-6">
          <div className="lg:hidden">
            <div className="text-2xl font-bold tracking-tight text-slate-900 font-[family-name:var(--font-display)]">
              Cadence
            </div>
            <p className="text-xs text-slate-500 mt-0.5">AI Voice Agent Studio</p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-7 sm:p-8 space-y-6">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB]">
                <Lock className="w-3.5 h-3.5" />
                {isClaimMode ? 'First-Run Admin Setup' : 'Staff Sign In'}
              </div>
              <h2 className="text-xl font-semibold text-slate-900">
                {isClaimMode ? 'Create your Admin account' : 'Sign in to Cadence'}
              </h2>
              <p className="text-xs text-slate-500 leading-relaxed">
                {isClaimMode
                  ? 'Protect your dashboard, live calls, and settings by creating the first administrator account. You can add team members inside Settings afterward.'
                  : 'Enter your assigned username and password to access your permitted workspace tabs.'}
              </p>
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700">Username</span>
                <input
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={isClaimMode ? 'admin' : 'e.g. admin or karthik'}
                  required={!authStatus.envAdminConfigured}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB]"
                />
              </label>

              {isClaimMode && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700">Display Name</span>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Damu"
                    maxLength={40}
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB]"
                  />
                </label>
              )}

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700">Password</span>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={isClaimMode ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      isClaimMode ? 'At least 8 characters' : 'Enter your password'
                    }
                    required
                    className="w-full pl-3.5 pr-10 py-2.5 text-sm rounded-lg border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 rounded-lg bg-[#2563EB] text-white text-sm font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-colors"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {isClaimMode ? 'Creating Admin...' : 'Signing in...'}
                  </>
                ) : isClaimMode ? (
                  'Create Admin & Enter Studio'
                ) : (
                  'Sign In'
                )}
              </button>
            </form>

            {isClaimMode && onContinueUnclaimed && (
              <div className="pt-2 border-t border-slate-100 text-center">
                <button
                  type="button"
                  onClick={onContinueUnclaimed}
                  className="text-xs font-medium text-slate-500 hover:text-slate-800 underline underline-offset-2"
                >
                  Skip for now and configure in Settings later
                </button>
              </div>
            )}
          </div>

          <p className="text-[11px] text-center text-slate-400">
            Session stays in browser memory only and clears when you sign out or refresh.
          </p>
        </div>
      </div>
    </div>
  );
}
