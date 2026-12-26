import { useState } from 'react';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Clock,
  Delete,
  Headphones,
  Loader2,
  PhoneOutgoing,
  X,
} from 'lucide-react';
import type { VoiceAgent } from '../types/agent';

interface WebDialpadModalProps {
  agents: VoiceAgent[];
  telecmiConfigured: boolean;
  authToken?: string | null;
  onRequireAuth?: () => void;
  onClose: () => void;
}

const RECENT_NUMBERS_KEY = 'cadence_dialpad_recent_v1';

const KEYPAD_KEYS: { digit: string; sub?: string }[] = [
  { digit: '1' },
  { digit: '2', sub: 'ABC' },
  { digit: '3', sub: 'DEF' },
  { digit: '4', sub: 'GHI' },
  { digit: '5', sub: 'JKL' },
  { digit: '6', sub: 'MNO' },
  { digit: '7', sub: 'PQRS' },
  { digit: '8', sub: 'TUV' },
  { digit: '9', sub: 'WXYZ' },
  { digit: '*', sub: '+' },
  { digit: '0', sub: '91' },
  { digit: '#' },
];

function loadRecentNumbers(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_NUMBERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string').slice(0, 5) : [];
  } catch {
    return [];
  }
}

function saveRecentNumber(phone: string): string[] {
  const existing = loadRecentNumbers().filter((n) => n !== phone);
  const next = [phone, ...existing].slice(0, 5);
  try {
    localStorage.setItem(RECENT_NUMBERS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

export function WebDialpadModal({
  agents,
  telecmiConfigured,
  authToken,
  onRequireAuth,
  onClose,
}: WebDialpadModalProps) {
  const [phoneInput, setPhoneInput] = useState('91');
  const [channel, setChannel] = useState<'sip' | 'telecmi'>(
    telecmiConfigured ? 'telecmi' : 'sip'
  );
  const [agentId, setAgentId] = useState<string>(agents[0]?.id || '');
  const [connectMode, setConnectMode] = useState<'ai' | 'human'>('ai');
  const [dialing, setDialing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [recentNumbers, setRecentNumbers] = useState<string[]>(() => loadRecentNumbers());

  const digits = phoneInput.replace(/\D/g, '');
  const selectedAgent = agents.find((a) => a.id === agentId) ?? agents[0];

  const handleKeyPress = (digit: string) => {
    setError(null);
    setSuccessMsg(null);
    setPhoneInput((prev) => `${prev}${digit}`.slice(0, 16));
  };

  const handleBackspace = () => {
    setError(null);
    setPhoneInput((prev) => prev.slice(0, -1));
  };

  const handlePlaceCall = async () => {
    setError(null);
    setSuccessMsg(null);
    if (digits.length < 7 || digits.length > 15) {
      setError('Enter a valid number with country code (e.g. 919876543210).');
      return;
    }

    setDialing(true);
    try {
      const endpoint = channel === 'sip' ? '/api/sip/outbound' : '/api/telecmi/outbound';
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (authToken) {
        headers.Authorization = `Bearer ${authToken}`;
      }
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          to: digits,
          agent: selectedAgent,
          connectMode,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        ok?: boolean;
      };

      if (res.status === 401) {
        onRequireAuth?.();
        setError(json.error || 'Please sign in with your staff account first.');
        return;
      }

      if (!res.ok) {
        setError(json.error || `Call failed (HTTP ${res.status}).`);
        return;
      }

      setRecentNumbers(saveRecentNumber(digits));
      setSuccessMsg(
        connectMode === 'human'
          ? `Dialing +${digits}. Once answered, it will alert your Transfer Queue so you can click Take Over immediately.`
          : json.message || `Dialing +${digits} with ${selectedAgent?.name || 'AI Agent'}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach server to place call.');
    } finally {
      setDialing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Outbound web dialpad"
    >
      <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <PhoneOutgoing className="w-4 h-4 text-[#2563EB]" />
            <h3 className="text-sm font-semibold text-slate-900">Web Dialpad</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialpad"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Channel & Connect Mode */}
          <div className="grid grid-cols-2 gap-2">
            <div className="inline-flex p-0.5 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() => setChannel('sip')}
                className={`flex-1 py-1.5 text-[11px] font-medium rounded transition-colors ${
                  channel === 'sip' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                SIP Trunk
              </button>
              <button
                type="button"
                onClick={() => setChannel('telecmi')}
                className={`flex-1 py-1.5 text-[11px] font-medium rounded transition-colors ${
                  channel === 'telecmi' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                TeleCMI
              </button>
            </div>

            <div className="inline-flex p-0.5 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() => setConnectMode('ai')}
                className={`flex-1 inline-flex items-center justify-center gap-1 py-1.5 text-[11px] font-medium rounded transition-colors ${
                  connectMode === 'ai' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <Bot className="w-3 h-3" />
                AI Call
              </button>
              <button
                type="button"
                onClick={() => setConnectMode('human')}
                className={`flex-1 inline-flex items-center justify-center gap-1 py-1.5 text-[11px] font-medium rounded transition-colors ${
                  connectMode === 'human' ? 'bg-white text-[#2563EB] shadow-xs' : 'text-slate-600'
                }`}
              >
                <Headphones className="w-3 h-3" />
                Human
              </button>
            </div>
          </div>

          {/* Agent selector */}
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-slate-500">
              {connectMode === 'human'
                ? 'Backup AI agent (if you hand back later)'
                : 'AI voice agent'}
            </span>
            <select
              value={agentId}
              onChange={(e) => setAgentId(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-md border border-slate-200 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB]"
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} — {a.voice}
                </option>
              ))}
            </select>
          </label>

          {/* Number display */}
          <div className="flex items-center gap-2 px-3 py-2.5 rounded-lg border border-slate-300 bg-[#F8F9FA]">
            <span className="text-base font-mono text-slate-400">+</span>
            <input
              type="tel"
              value={phoneInput}
              onChange={(e) => {
                setError(null);
                setSuccessMsg(null);
                setPhoneInput(e.target.value.replace(/[^\d+*#]/g, '').slice(0, 16));
              }}
              placeholder="919876543210"
              aria-label="Phone number to dial"
              className="flex-1 bg-transparent text-lg font-mono tracking-wider text-slate-900 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleBackspace}
              aria-label="Delete digit"
              className="p-1.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/70"
            >
              <Delete className="w-4 h-4" />
            </button>
          </div>

          {/* DTMF Keypad */}
          <div className="grid grid-cols-3 gap-2">
            {KEYPAD_KEYS.map((k) => (
              <button
                key={k.digit}
                type="button"
                onClick={() => handleKeyPress(k.digit)}
                className="h-12 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 active:bg-slate-100 flex flex-col items-center justify-center transition-colors"
              >
                <span className="text-base font-semibold font-mono text-slate-900 leading-none">
                  {k.digit}
                </span>
                {k.sub && (
                  <span className="text-[9px] font-medium tracking-widest text-slate-400 mt-0.5">
                    {k.sub}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* Recent dialed numbers */}
          {recentNumbers.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1 text-[11px] font-medium text-slate-500">
                <Clock className="w-3 h-3" />
                Recent numbers
              </div>
              <div className="flex flex-wrap gap-1.5">
                {recentNumbers.map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => {
                      setPhoneInput(num);
                      setError(null);
                      setSuccessMsg(null);
                    }}
                    className="px-2 py-1 text-[11px] font-mono rounded border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  >
                    +{num}
                  </button>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="p-2.5 rounded-md bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-2.5 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <span>{successMsg}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => void handlePlaceCall()}
            disabled={dialing || digits.length < 7}
            className="w-full py-2.5 rounded-lg bg-[#2563EB] text-white text-sm font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-colors"
          >
            {dialing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Dialing +{digits}...
              </>
            ) : (
              <>
                <PhoneOutgoing className="w-4 h-4" />
                {connectMode === 'human' ? 'Dial & Connect Me' : 'Place AI Call'}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
