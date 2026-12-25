import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Loader2,
  PhoneOutgoing,
  Terminal,
} from 'lucide-react';

interface PiopiyAgentStatus {
  configured: boolean;
  hasAgentId: boolean;
  hasToken: boolean;
  hasCallerId: boolean;
  callerIdDisplay: string | null;
  endpoint: string;
}

const SETUP_CMD = `cd /opt/cadence
sudo apt install -y python3-venv
python3 -m venv .venv
source .venv/bin/activate
pip install -r pipecat-agent/requirements.txt
pm2 start .venv/bin/python --name piopiy-worker -- pipecat-agent/agent.py
pm2 save`;

export function PiopiyPipecatCard() {
  const [status, setStatus] = useState<PiopiyAgentStatus | null>(null);
  const [callerId, setCallerId] = useState('');
  const [toNumber, setToNumber] = useState('');
  const [isCalling, setIsCalling] = useState(false);
  const [copied, setCopied] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/piopiy/agent/status');
      if (!res.ok) return;
      const data = (await res.json()) as PiopiyAgentStatus;
      setStatus(data);
      if (data.callerIdDisplay && !callerId) {
        setCallerId(data.callerIdDisplay.replace(/[^\d]/g, ''));
      }
    } catch {
      // ignore transient polling failure
    }
  }, [callerId]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(SETUP_CMD);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  const handleCall = async (e: FormEvent) => {
    e.preventDefault();
    setIsCalling(true);
    setResult(null);
    try {
      const res = await fetch('/api/piopiy/agent/call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toNumber: toNumber.trim(),
          callerId: callerId.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        callId?: string;
        apiStatus?: string;
        toNumber?: string;
      };
      if (!res.ok) {
        setResult({
          ok: false,
          message: data.error || 'Could not place call via PIOPIY Agent API.',
        });
        return;
      }
      setResult({
        ok: true,
        message: `Request accepted (${data.apiStatus || 'queued'}) for ${
          data.toNumber || toNumber
        }${data.callId ? ` · ID: ${data.callId}` : ''}. Waiting for worker & recipient to answer.`,
      });
      setToNumber('');
    } catch (err) {
      setResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Network error calling PIOPIY Agent API.',
      });
    } finally {
      setIsCalling(false);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h3 className="text-sm font-semibold text-slate-900">
              PIOPIY Agent Worker (pipecat-piopiy v3)
            </h3>
            <span
              className={`text-[11px] font-medium px-2 py-0.5 rounded border ${
                status?.configured
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {status?.configured ? 'API Ready' : 'Needs PIOPIY_AGENT_ID & PIOPIY_TOKEN'}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Connects outbound from your server to TeleCMI cloud via{' '}
            <code className="font-mono text-slate-700">telecmi/pipecat-piopiy</code> — no
            Asterisk, port 5060, or HTTPS webhooks required.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
          <span className={status?.hasAgentId ? 'text-emerald-700' : 'text-slate-400'}>
            PIOPIY_AGENT_ID: {status?.hasAgentId ? 'SET' : 'MISSING'}
          </span>
          <span className={status?.hasToken ? 'text-emerald-700' : 'text-slate-400'}>
            PIOPIY_TOKEN: {status?.hasToken ? 'SET' : 'MISSING'}
          </span>
          <span className={status?.hasCallerId ? 'text-emerald-700' : 'text-slate-400'}>
            PIOPIY_CALLER_ID: {status?.hasCallerId ? 'SET' : 'MISSING'}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <form onSubmit={handleCall} className="lg:col-span-6 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Caller ID (PIOPIY Number)
              </label>
              <input
                type="tel"
                value={callerId}
                onChange={(e) => setCallerId(e.target.value)}
                placeholder="917948568581"
                className="w-full px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Destination Number
              </label>
              <input
                type="tel"
                required
                value={toNumber}
                onChange={(e) => setToNumber(e.target.value)}
                placeholder="916380778921"
                className="w-full px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isCalling || !toNumber.trim()}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
          >
            {isCalling ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <PhoneOutgoing className="w-3.5 h-3.5" />
            )}
            Place Outbound Call via pipecat-piopiy
          </button>

          {result && (
            <div
              role="status"
              className={`flex items-start gap-2 p-2.5 rounded-md border text-xs ${
                result.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {result.ok ? (
                <Check className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{result.message}</span>
            </div>
          )}
        </form>

        <div className="lg:col-span-6 space-y-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <Terminal className="w-3.5 h-3.5 text-slate-500" />
              Start Python 3.11+ Worker on Your Server
            </span>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2563EB] hover:text-blue-700"
            >
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono leading-relaxed overflow-x-auto">
            {SETUP_CMD}
          </pre>
        </div>
      </div>
    </section>
  );
}
