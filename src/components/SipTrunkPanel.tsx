import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Network,
  PhoneCall,
  PhoneIncoming,
  PhoneOutgoing,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Search,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
  WifiOff,
} from 'lucide-react';
import {
  SipDidNumber,
  SipStatusResponse,
  SipAudioCodec,
  SipAuthMode,
  SipTransportProtocol,
  VoiceAgent,
} from '../types/agent';
import { AgentAvatar } from './AgentAvatar';

interface SipTrunkPanelProps {
  agents: VoiceAgent[];
  selectedAgent: VoiceAgent;
}

const TELECOM_REGIONS = [
  'Tamil Nadu & Chennai',
  'Karnataka & Bengaluru',
  'Maharashtra & Mumbai',
  'Delhi NCR',
  'Telangana & Andhra Pradesh',
  'Gujarat',
  'Kerala',
  'West Bengal & Kolkata',
  'Uttar Pradesh',
  'Rajasthan',
  'Pan-India (National)',
];

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function SipTrunkPanel({ agents, selectedAgent }: SipTrunkPanelProps) {
  const [status, setStatus] = useState<SipStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [probing, setProbing] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Trunk Config Form State
  const [trunkName, setTrunkName] = useState('TeleCMI PIOPIY SIP Trunk (Testsip)');
  const [circle, setCircle] = useState('Tamil Nadu & Chennai');
  const [sbcHost, setSbcHost] = useState('');
  const [sbcPort, setSbcPort] = useState('5060');
  const [sipDomain, setSipDomain] = useState('your_namespace.piopiy.io');
  const [transport, setTransport] = useState<SipTransportProtocol>('UDP');
  const [authMode, setAuthMode] = useState<SipAuthMode>('ip_whitelist');
  const [pilotNumber, setPilotNumber] = useState('');
  const [preferredCodec, setPreferredCodec] = useState<SipAudioCodec>('alaw');
  const [maxChannels, setMaxChannels] = useState('30');
  const [defaultAgentId, setDefaultAgentId] = useState(selectedAgent.id);
  const [savingTrunk, setSavingTrunk] = useState(false);

  // Add DID Form State
  const [newDidNumber, setNewDidNumber] = useState('');
  const [newDidLabel, setNewDidLabel] = useState('');
  const [newDidDept, setNewDidDept] = useState('Support');
  const [newDidAgentId, setNewDidAgentId] = useState(selectedAgent.id);
  const [newDidInbound, setNewDidInbound] = useState(true);
  const [newDidOutbound, setNewDidOutbound] = useState(true);
  const [addingDid, setAddingDid] = useState(false);
  const [busyDidId, setBusyDidId] = useState<string | null>(null);

  // Test DID Routing State
  const [testDidInput, setTestDidInput] = useState('');
  const [testingRoute, setTestingRoute] = useState(false);
  const [routeTestResult, setRouteTestResult] = useState<{
    didQuery: string;
    routeSource: 'did_match' | 'default_agent';
    codec: string;
    agent: { id: string; name: string; role: string; voice: string };
    matchedDid: SipDidNumber | null;
  } | null>(null);

  // Outbound Dialer State
  const [outboundFromDid, setOutboundFromDid] = useState('');
  const [outboundTo, setOutboundTo] = useState('');
  const [outboundAgentId, setOutboundAgentId] = useState(selectedAgent.id);
  const [dialing, setDialing] = useState(false);

  // Indian Number Connection Method Tab
  const [configTab, setConfigTab] = useState<
    'piopiy_sip' | 'exotel' | 'plivo' | 'smartflo' | 'hardware_gw'
  >('piopiy_sip');
  const [expandedCallId, setExpandedCallId] = useState<string | null>(null);
  const [hydratedForm, setHydratedForm] = useState(false);

  // PIOPIY SIP Trunk (Testsip) Configurator State
  const [piopiyMode, setPiopiyMode] = useState<'registration' | 'ip_whitelist'>('registration');
  const [piopiySbc, setPiopiySbc] = useState<'mum.piopiy.com' | 'sin.piopiy.com' | 'bom.piopiy.com'>('mum.piopiy.com');
  const [piopiyNamespace, setPiopiyNamespace] = useState('');
  const [piopiyUsername, setPiopiyUsername] = useState('');
  const [piopiyStaticIp, setPiopiyStaticIp] = useState('');
  const [piopiyCallerId, setPiopiyCallerId] = useState('');
  const [piopiyCodec, setPiopiyCodec] = useState<'alaw' | 'ulaw'>('alaw');
  const [piopiyTransport, setPiopiyTransport] = useState<'UDP' | 'TCP'>('UDP');
  const [savingPiopiy, setSavingPiopiy] = useState(false);
  const [piopiyFeedback, setPiopiyFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [trunkSaveFeedback, setTrunkSaveFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/sip/status');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load SIP Trunk status.');
      const typed = data as SipStatusResponse;
      setStatus(typed);
      if (!hydratedForm) {
        setTrunkName(typed.trunk.trunkName);
        setCircle(typed.trunk.circle);
        setSbcHost(typed.trunk.sbcHost);
        setSbcPort(String(typed.trunk.sbcPort));
        setSipDomain(typed.trunk.sipDomain);
        setTransport(typed.trunk.transport);
        setAuthMode(typed.trunk.authMode);
        setPilotNumber(typed.trunk.pilotNumber);
        setPreferredCodec(typed.trunk.preferredCodec);
        setMaxChannels(String(typed.trunk.maxChannels));
        setDefaultAgentId(typed.trunk.defaultAgentId || selectedAgent.id);
        setOutboundFromDid(typed.dids[0]?.didNumber || typed.trunk.pilotNumber || '');
        if (typed.trunk.piopiy) {
          setPiopiyMode(typed.trunk.piopiy.mode);
          setPiopiySbc(typed.trunk.piopiy.sbcHost);
          setPiopiyNamespace(typed.trunk.piopiy.namespace);
          setPiopiyUsername(typed.trunk.piopiy.username);
          setPiopiyStaticIp(typed.trunk.piopiy.staticPublicIp);
          setPiopiyCallerId(typed.trunk.piopiy.callerId);
          setPiopiyCodec(typed.trunk.piopiy.codec);
          setPiopiyTransport(typed.trunk.piopiy.transport);
        }
        setHydratedForm(true);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to reach server.');
    } finally {
      setLoading(false);
    }
  }, [hydratedForm, selectedAgent.id]);

  useEffect(() => {
    void fetchStatus();
    const timer = window.setInterval(() => {
      void fetchStatus();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [fetchStatus]);

  const handleRunSipProbe = async () => {
    clearFeedback();
    setProbing(true);
    try {
      const res = await fetch('/api/sip/probe', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'SIP registration check failed.');
      await fetchStatus();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to run SIP check.');
    } finally {
      setProbing(false);
    }
  };

  const clearFeedback = () => {
    setErrorBanner(null);
    setSuccessBanner(null);
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSaveTrunk = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setTrunkSaveFeedback(null);
    setSavingTrunk(true);
    try {
      const fallbackAgent = agents.find((a) => a.id === defaultAgentId) ?? selectedAgent;
      const res = await fetch('/api/sip/trunk', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trunkName,
          circle,
          sbcHost,
          sbcPort: Number(sbcPort) || 5060,
          sipDomain,
          transport,
          authMode,
          pilotNumber,
          preferredCodec,
          maxChannels: Number(maxChannels) || 30,
          defaultAgentId: fallbackAgent.id,
          defaultAgent: fallbackAgent,
          piopiy: {
            mode: piopiyMode,
            sbcHost: piopiySbc,
            namespace: piopiyNamespace.trim().replace(/\.piopiy\.io$/i, ''),
            username: piopiyUsername.trim().split('@')[0].trim(),
            staticPublicIp: piopiyStaticIp.trim(),
            callerId: piopiyCallerId.trim(),
            codec: piopiyCodec,
            transport: piopiyTransport,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save SIP Trunk profile.');
      const msg = 'Saved SIP Trunk settings.';
      setSuccessBanner(msg);
      setTrunkSaveFeedback({ type: 'success', message: msg });
      await fetchStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save trunk settings.';
      setErrorBanner(msg);
      setTrunkSaveFeedback({ type: 'error', message: msg });
    } finally {
      setSavingTrunk(false);
    }
  };

  const handleAddDid = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    const assignedAgent = agents.find((a) => a.id === newDidAgentId) ?? selectedAgent;
    setAddingDid(true);
    try {
      const res = await fetch('/api/sip/dids', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          didNumber: newDidNumber,
          label: newDidLabel,
          department: newDidDept,
          agent: assignedAgent,
          enabled: true,
          allowInbound: newDidInbound,
          allowOutbound: newDidOutbound,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add DID number.');
      setNewDidNumber('');
      setNewDidLabel('');
      setSuccessBanner(`Bound DID ${data.did.didNumber} to ${assignedAgent.name}.`);
      await fetchStatus();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to bind DID number.');
    } finally {
      setAddingDid(false);
    }
  };

  const handleReassignDidAgent = async (did: SipDidNumber, nextAgentId: string) => {
    clearFeedback();
    const target = agents.find((a) => a.id === nextAgentId);
    if (!target) return;
    setBusyDidId(did.id);
    try {
      const res = await fetch(`/api/sip/dids/${encodeURIComponent(did.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent: target }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to reassign DID.');
      setSuccessBanner(`Routed ${did.didNumber} to ${target.name}.`);
      await fetchStatus();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not update DID.');
    } finally {
      setBusyDidId(null);
    }
  };

  const handleToggleDid = async (did: SipDidNumber) => {
    clearFeedback();
    setBusyDidId(did.id);
    try {
      const res = await fetch(`/api/sip/dids/${encodeURIComponent(did.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !did.enabled }),
      });
      if (!res.ok) throw new Error('Failed to toggle DID.');
      await fetchStatus();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not update DID.');
    } finally {
      setBusyDidId(null);
    }
  };

  const handleDeleteDid = async (did: SipDidNumber) => {
    clearFeedback();
    setBusyDidId(did.id);
    try {
      const res = await fetch(`/api/sip/dids/${encodeURIComponent(did.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Failed to remove DID.');
      await fetchStatus();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not remove DID.');
    } finally {
      setBusyDidId(null);
    }
  };

  const handleTestDidRoute = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!testDidInput.trim()) return;
    setTestingRoute(true);
    try {
      const res = await fetch('/api/sip/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ did: testDidInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Route check failed.');
      setRouteTestResult(data);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not test DID route.');
    } finally {
      setTestingRoute(false);
    }
  };

  const handleOutboundCall = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setDialing(true);
    try {
      const chosenAgent = agents.find((a) => a.id === outboundAgentId) ?? selectedAgent;
      const res = await fetch('/api/sip/outbound', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromDid: outboundFromDid || pilotNumber,
          to: outboundTo,
          agent: chosenAgent,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Outbound SIP call failed.');
      setSuccessBanner(
        `Dispatched outbound call (${data.callId}) from ${data.fromDid} to ${data.to} using ${chosenAgent.name}.`
      );
      setOutboundTo('');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Outbound call failed.');
    } finally {
      setDialing(false);
    }
  };

  // Ready-to-Use Indian Number & Cloud Voice Setup Guides (No Asterisk / FreeSWITCH Required)
  const cleanPilot = pilotNumber.replace(/[^\d]/g, '') || '914461234500';
  const bridgeWsUrl = status?.bridgeWsUrl || 'wss://your-app-domain/ws/sip-bridge';
  const exotelConnectUrl =
    status?.exotelConnectUrl || 'https://your-app-domain/api/sip/exotel/connect';
  const plivoAnswerUrl =
    status?.plivoAnswerUrl || 'https://your-app-domain/api/sip/plivo/answer';
  const smartfloAnswerUrl =
    status?.smartfloAnswerUrl || 'https://your-app-domain/api/sip/smartflo/answer';

  const exotelConfig = `# =====================================================================
# Option 1: Exotel India (+91 ExoPhone) — NO SIP SERVER
# Supports Indian +91 / 044 / 080 / 1800 numbers natively (TRAI compliant)
# =====================================================================

1. In Exotel Dashboard -> App Bazaar -> Create New Call Flow:
   - Drag the "Voicebot" (or "AgentStream") Applet into the flow.
   - Set Dynamic WebSocket Endpoint URL (GET) to:
     ${exotelConnectUrl}

   (Or paste Static WSS URL directly if your Exotel plan uses static URLs):
     ${bridgeWsUrl}?provider=exotel&did=${cleanPilot}&codec=pcm8

2. Audio Format in Exotel Voicebot Applet:
   - Sample Rate: 8000 Hz (8kHz) Linear16 PCM (pcm8)
   - Bidirectional Streaming: Enabled

3. Link your Exotel Indian Virtual Number (ExoPhone) to this Call Flow.
   - Forward any existing Indian landline or virtual number to your Exotel ExoPhone if needed.
   - Cadence automatically matches the called DID and answers live.`;

  const plivoConfig = `<!-- =================================================================== -->
<!-- Option 2: Plivo India (+91 DID) — Native Bidirectional XML Stream   -->
<!-- No Asterisk or FreeSWITCH needed. Paste Answer URL into Plivo App.  -->
<!-- =================================================================== -->

1. In Plivo Console -> Voice -> Applications -> Add New Application:
   - Answer URL (POST or GET):
     ${plivoAnswerUrl}

2. Assign your Indian +91 Plivo Number
   to this Application.

3. Cadence automatically responds with this live Plivo Stream XML:
<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Stream bidirectional="true"
          audioTrack="inbound"
          contentType="audio/x-l16;rate=8000"
          keepCallAlive="true">
    ${bridgeWsUrl}?provider=plivo&amp;did=${cleanPilot}&amp;codec=pcm8
  </Stream>
</Response>`;

  const smartfloConfig = `// =====================================================================
// Option 3: Tata Tele Smartflo / Airtel IQ / Ozonetel (Indian Cloud SIP)
// Works with Indian 1800, 0XX STD, and Cloud Virtual Numbers
// =====================================================================

1. In Tata Smartflo / Airtel IQ Dashboard -> Voice Bot / Audio Streaming:
   - Webhook / Answer Endpoint:
     ${smartfloAnswerUrl}

   - Direct Bidirectional WebSocket URL:
     ${bridgeWsUrl}?provider=smartflo&did=${cleanPilot}&codec=ulaw

2. Stream Settings:
   - Protocol: Secure WebSocket (WSS / Port 443)
   - Codec: G.711 u-law (8 kHz) or Linear PCM (8 kHz)
   - Media Format: JSON { "event": "media", "media": { "payload": "<base64>" } }

3. Assign your Indian DID in Tata Smartflo / Airtel IQ and bind the same
   DID above under "SIP DID Numbers" so Cadence routes to the right AI agent.`;


  const hardwareGwConfig = `# =====================================================================
# Option 4: Plug-and-Play Hardware GSM / FXO VoIP Box (SIM or RJ11)
# No Linux / Asterisk / FreeSWITCH command line required!
# =====================================================================

Best if you have a physical 4G SIM card or RJ11 landline port and want to connect it directly via a simple Web UI box:

Recommended Indian Hardware Gateways (₹4,500 – ₹14,000 one-time):
  - Yeastar TG100 / TG200 (1-2 Port 4G VoLTE GSM Gateway — supports 4G VoLTE SIM)
  - Dinstar UC2000-VE (4G VoLTE SIM Gateway — supports Airtel/BSNL/4G SIM)
  - Grandstream HT813 (1 FXO Port — plugs into landline RJ11 jack)

Web UI Setup (takes 5 minutes):
1. Insert 4G SIM (or plug RJ11 phone cable into FXO port).
2. Connect the box to your office Wi-Fi / LAN router.
3. In the gateway Web UI -> Trunk / Hotline Forward:
   - Route incoming calls to your TeleCMI / Exotel / Plivo SIP URI, OR
   - Register the gateway to a managed India Cloud SBC (LiveKit Mumbai /
     Exotel SIP Trunk) pointing to:
     ${bridgeWsUrl}?did=${cleanPilot}&codec=alaw`;

  // PIOPIY SIP Trunk (Testsip) Config Generator — matches doc.piopiy.com/piopiy-api/docs/sip-trunk/configuration
  const piopiyUsernameHasAt = piopiyUsername.includes('@');
  const cleanPiopiyUser = (piopiyUsername.trim().split('@')[0] || 'your_sip_username').trim();
  const cleanPiopiyNs = piopiyNamespace.trim().replace(/\.piopiy\.io$/i, '') || 'your_namespace';
  const cleanPiopiyDomain = `${cleanPiopiyNs}.piopiy.io`;
  const cleanPiopiyCallerId =
    piopiyCallerId.trim().replace(/[^\d+]/g, '') || `+${cleanPilot}`;
  const cleanPiopiyStaticIp = piopiyStaticIp.trim() || 'YOUR_STATIC_PUBLIC_IPV4';
  const piopiyTransportLower = piopiyTransport.toLowerCase();

  const piopiySipConfig =
    piopiyMode === 'registration'
      ? `; =====================================================================
; TeleCMI PIOPIY SIP Trunk (Testsip) — Registration Mode (Dynamic IP)
; Docs: https://doc.piopiy.com/piopiy-api/docs/sip-trunk/configuration
; Outbound Proxy: ${piopiySbc}:5060 (${piopiyTransport}) | Domain: ${cleanPiopiyDomain}
; =====================================================================

; --- /etc/asterisk/pjsip.conf ---
[transport-${piopiyTransportLower}]
type=transport
protocol=${piopiyTransportLower}
bind=0.0.0.0:5060

[piopiy_auth]
type=auth
auth_type=userpass
; IMPORTANT: Keep Username separate from domain (do NOT append @domain,
; otherwise %40 URL-encoding causes 401 Unauthorized).
username=${cleanPiopiyUser}
password=\${PIOPIY_SIP_PASSWORD}

[piopiy_reg]
type=registration
transport=transport-${piopiyTransportLower}
outbound_auth=piopiy_auth
server_uri=sip:${cleanPiopiyDomain}
client_uri=sip:${cleanPiopiyUser}@${cleanPiopiyDomain}
outbound_proxy=sip:${piopiySbc}:5060\\;lr
expiration=1800
retry_interval=60
forbidden_retry_interval=600

[piopiy_aor]
type=aor
contact=sip:${cleanPiopiyDomain}
outbound_proxy=sip:${piopiySbc}:5060\\;lr
qualify_frequency=30

[piopiy_trunk]
type=endpoint
transport=transport-${piopiyTransportLower}
context=from-piopiy
disallow=all
allow=${piopiyCodec}
dtmf_mode=rfc4733
outbound_auth=piopiy_auth
aors=piopiy_aor
from_user=${cleanPiopiyUser}
from_domain=${cleanPiopiyDomain}
outbound_proxy=sip:${piopiySbc}:5060\\;lr
rtp_symmetric=yes
force_rport=yes
rewrite_contact=yes
direct_media=no

[piopiy_identify]
type=identify
endpoint=piopiy_trunk
match=${piopiySbc}

; --- /etc/asterisk/extensions.conf ---
; Inbound calls -> Cadence bridge (${bridgeWsUrl})
[from-piopiy]
exten => _X.,1,NoOp(PIOPIY inbound DID \${EXTEN} from \${CALLERID(num)})
 same => n,Answer()
 same => n,Set(DID=\${EXTEN})
 same => n,AudioSocket(\${UNIQUEID},127.0.0.1:9092)
 same => n,Hangup()

; Outbound calls -> E.164 format (+919876543210 or 919876543210)
; outbound_auth above automatically handles 407 Proxy Authentication Required
[to-piopiy]
exten => _+X.,1,NoOp(PIOPIY outbound E.164 call to \${EXTEN})
 same => n,Set(CALLERID(num)=${cleanPiopiyCallerId})
 same => n,Dial(PJSIP/\${EXTEN}@piopiy_trunk,45)
 same => n,Hangup()`
      : `; =====================================================================
; TeleCMI PIOPIY SIP Trunk (Testsip) — Unregistered / IP Whitelist Mode
; Docs: https://doc.piopiy.com/piopiy-api/docs/sip-trunk/configuration
; Regional SBC: ${piopiySbc}:5060 (${piopiyTransport}) | Static IP: ${cleanPiopiyStaticIp}
; =====================================================================

; Whitelist ${cleanPiopiyStaticIp} in TeleCMI Dashboard -> Testsip -> IP Whitelist.
; Note: Shared hosting and AI Studio preview URLs do not provide a static IPv4
; or SIP port 5060. Use a KVM VPS (Hostinger KVM / Hetzner / AWS EC2).

; --- /etc/asterisk/pjsip.conf ---
[transport-${piopiyTransportLower}]
type=transport
protocol=${piopiyTransportLower}
bind=0.0.0.0:5060
external_signaling_address=${cleanPiopiyStaticIp}
external_media_address=${cleanPiopiyStaticIp}

[piopiy_aor]
type=aor
contact=sip:${piopiySbc}:5060
qualify_frequency=30

[piopiy_trunk]
type=endpoint
transport=transport-${piopiyTransportLower}
context=from-piopiy
disallow=all
allow=${piopiyCodec}
dtmf_mode=rfc4733
aors=piopiy_aor
from_domain=${piopiySbc}
rtp_symmetric=yes
force_rport=yes
rewrite_contact=yes
direct_media=no

[piopiy_identify]
type=identify
endpoint=piopiy_trunk
match=${piopiySbc}

; --- /etc/asterisk/extensions.conf ---
; REQUIRED: Initial outbound INVITE must include X-Piopiy-Username header.
[piopiy-headers]
exten => add_user,1,Set(PJSIP_HEADER(add,X-Piopiy-Username)=${cleanPiopiyUser})
 same => n,Return()

[to-piopiy]
exten => _+X.,1,NoOp(PIOPIY IP-peered outbound E.164 call to \${EXTEN})
 same => n,Set(CALLERID(num)=${cleanPiopiyCallerId})
 same => n,Dial(PJSIP/\${EXTEN}@piopiy_trunk,45,b(piopiy-headers^add_user^1))
 same => n,Hangup()

[from-piopiy]
exten => _X.,1,NoOp(PIOPIY inbound DID \${EXTEN} from \${CALLERID(num)})
 same => n,Answer()
 same => n,AudioSocket(\${UNIQUEID},127.0.0.1:9092)
 same => n,Hangup()`;

  const handleApplyPiopiyToTrunk = async () => {
    clearFeedback();
    setPiopiyFeedback(null);
    setSavingPiopiy(true);

    const nextTrunkName = 'TeleCMI PIOPIY SIP Trunk (Testsip)';
    const nextDomain = piopiyMode === 'registration' ? cleanPiopiyDomain : piopiySbc;
    const nextAuthMode: SipAuthMode =
      piopiyMode === 'registration' ? 'sip_digest' : 'ip_whitelist';
    const nextPilot = piopiyCallerId.trim() ? cleanPiopiyCallerId : pilotNumber;
    const strippedUsername = piopiyUsername.trim().split('@')[0].trim();
    const cleanedNamespace = piopiyNamespace.trim().replace(/\.piopiy\.io$/i, '');

    try {
      const fallbackAgent = agents.find((a) => a.id === defaultAgentId) ?? selectedAgent;
      const res = await fetch('/api/sip/trunk', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trunkName: nextTrunkName,
          circle,
          sbcHost: piopiySbc,
          sbcPort: 5060,
          sipDomain: nextDomain,
          transport: piopiyTransport,
          authMode: nextAuthMode,
          pilotNumber: nextPilot,
          preferredCodec: piopiyCodec,
          maxChannels: Number(maxChannels) || 30,
          defaultAgentId: fallbackAgent.id,
          defaultAgent: fallbackAgent,
          piopiy: {
            mode: piopiyMode,
            sbcHost: piopiySbc,
            namespace: cleanedNamespace,
            username: strippedUsername,
            staticPublicIp: piopiyStaticIp.trim(),
            callerId: piopiyCallerId.trim(),
            codec: piopiyCodec,
            transport: piopiyTransport,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save PIOPIY SIP Trunk details.');

      setTrunkName(nextTrunkName);
      setSbcHost(piopiySbc);
      setSbcPort('5060');
      setSipDomain(nextDomain);
      setTransport(piopiyTransport);
      setAuthMode(nextAuthMode);
      setPreferredCodec(piopiyCodec);
      if (piopiyCallerId.trim()) {
        setPilotNumber(cleanPiopiyCallerId);
      }
      if (strippedUsername !== piopiyUsername) {
        setPiopiyUsername(strippedUsername);
      }

      const msg = `Saved PIOPIY (${
        piopiyMode === 'registration' ? 'Registration' : 'IP Whitelist'
      }) details and updated the trunk profile.`;
      setPiopiyFeedback({ type: 'success', message: msg });
      setSuccessBanner(msg);
      await fetchStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save PIOPIY SIP details.';
      setPiopiyFeedback({ type: 'error', message: msg });
      setErrorBanner(msg);
    } finally {
      setSavingPiopiy(false);
    }
  };

  const activeConfigSnippet =
    configTab === 'piopiy_sip'
      ? piopiySipConfig
      : configTab === 'exotel'
      ? exotelConfig
      : configTab === 'plivo'
      ? plivoConfig
      : configTab === 'smartflo'
      ? smartfloConfig
      : hardwareGwConfig;

  const dids = status?.dids ?? [];
  const gateway = status?.gateway ?? null;
  const gatewayOnline = gateway?.online ?? false;
  const activeCalls = status?.activeSipCalls ?? 0;

  // Derive 3-state SIP registration indicator: Registered | Registering | Failed
  const sipConnectionStatus: 'Registered' | 'Registering' | 'Failed' = (() => {
    if (probing || savingTrunk) return 'Registering';
    if (!gateway) return 'Registering';
    if (gateway.registrationState === 'failed') return 'Failed';
    if (
      gateway.online &&
      (gateway.registrationState === 'registered' || gateway.registrationState === 'ip_peered')
    ) {
      return 'Registered';
    }
    return 'Registering';
  })();

  const packetLossPct = gateway?.packetLossPct ?? null;
  const packetsReceived = gateway?.packetsReceived ?? 0;
  const packetsLost = gateway?.packetsLost ?? 0;
  const jitterMs = gateway?.jitterMs ?? null;
  const latencyMs = gateway?.latencyMs ?? null;
  const lastSipCode = gateway?.lastSipResponseCode ?? null;
  const packetLossHistory = gateway?.packetLossHistory ?? [];

  const packetLossSeverity: 'healthy' | 'warning' | 'critical' | 'idle' =
    packetLossPct === null
      ? 'idle'
      : packetLossPct < 1
      ? 'healthy'
      : packetLossPct <= 3
      ? 'warning'
      : 'critical';

  const formatHeartbeatAge = (iso: string | null | undefined) => {
    if (!iso) return 'No heartbeat yet';
    const diffSec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    if (diffSec < 5) return 'Just now';
    if (diffSec < 60) return `${diffSec}s ago`;
    const mins = Math.floor(diffSec / 60);
    return `${mins}m ago`;
  };

  return (
    <div className="flex-1 h-full overflow-y-auto bg-[#F8F9FA]">
      <div className="max-w-6xl mx-auto px-6 py-6 space-y-6">
        {/* Top Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-bold tracking-tight text-slate-900 font-[family-name:var(--font-display)]">
                SIP Trunk (PIOPIY / Cloud Voice)
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-xs font-medium rounded-md border ${
                  sipConnectionStatus === 'Registered'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : sipConnectionStatus === 'Failed'
                    ? 'border-red-200 bg-red-50 text-red-700'
                    : 'border-amber-200 bg-amber-50 text-amber-800'
                }`}
              >
                <Radio className="w-3 h-3" />
                {sipConnectionStatus === 'Registered'
                  ? `Registered (${gateway?.gatewayName || 'Connected'})`
                  : sipConnectionStatus === 'Failed'
                  ? 'Registration Failed'
                  : 'Registering'}
              </span>
            </div>
            <p className="text-sm text-slate-600 mt-1">
              Configure your TeleCMI PIOPIY SIP Trunk (Testsip), assign DID numbers to AI voice agents, and monitor live SIP registration and audio quality.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void fetchStatus()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh Status
          </button>
        </div>

        {/* Real-Time SIP Registration & Packet Loss Diagnostics Card */}
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
                  sipConnectionStatus === 'Registered'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : sipConnectionStatus === 'Failed'
                    ? 'bg-red-50 border-red-200 text-red-600'
                    : 'bg-amber-50 border-amber-200 text-amber-700'
                }`}
              >
                {sipConnectionStatus === 'Registered' ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : sipConnectionStatus === 'Failed' ? (
                  <WifiOff className="w-4 h-4" />
                ) : (
                  <Loader2 className="w-4 h-4 animate-spin" />
                )}
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">
                    SIP Registration &amp; Packet Loss Diagnostics
                  </h2>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-semibold rounded border ${
                      sipConnectionStatus === 'Registered'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : sipConnectionStatus === 'Failed'
                        ? 'bg-red-50 border-red-200 text-red-700'
                        : 'bg-amber-50 border-amber-200 text-amber-800'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        sipConnectionStatus === 'Registered'
                          ? 'bg-emerald-500'
                          : sipConnectionStatus === 'Failed'
                          ? 'bg-red-500'
                          : 'bg-amber-500 animate-pulse'
                      }`}
                    />
                    {sipConnectionStatus}
                  </span>
                  {lastSipCode !== null && (
                    <span className="px-1.5 py-0.5 text-[11px] font-mono rounded bg-slate-100 text-slate-700 border border-slate-200">
                      SIP {lastSipCode}
                      {lastSipCode === 200
                        ? ' OK'
                        : lastSipCode === 401
                        ? ' Unauthorized'
                        : lastSipCode === 403
                        ? ' Forbidden'
                        : lastSipCode === 408
                        ? ' Timeout'
                        : ''}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  {gateway?.gatewayName ? `${gateway.gatewayName} · ` : ''}
                  {status?.trunk.sbcHost
                    ? `${status.trunk.sbcHost}:${status.trunk.sbcPort} (${status.trunk.transport})`
                    : 'SBC host not set'}
                  {' · '}
                  Last heartbeat: {formatHeartbeatAge(gateway?.lastHeartbeatAt)}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleRunSipProbe()}
              disabled={probing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-[#F8F9FA] text-slate-800 hover:bg-slate-100 disabled:opacity-50 transition-colors"
            >
              {probing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Activity className="w-3.5 h-3.5 text-[#2563EB]" />
              )}
              Check Registration
            </button>
          </div>

          {/* Real-Time Telemetry Metrics Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            {/* Packet Loss Rate */}
            <div className="p-3 rounded-lg bg-[#F8F9FA] border border-slate-200">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-500">Packet Loss</span>
                <span
                  className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                    packetLossSeverity === 'healthy'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                      : packetLossSeverity === 'warning'
                      ? 'bg-amber-50 border-amber-200 text-amber-800'
                      : packetLossSeverity === 'critical'
                      ? 'bg-red-50 border-red-200 text-red-700'
                      : 'bg-white border-slate-200 text-slate-500'
                  }`}
                >
                  {packetLossSeverity === 'healthy'
                    ? 'Healthy'
                    : packetLossSeverity === 'warning'
                    ? 'Degraded'
                    : packetLossSeverity === 'critical'
                    ? 'Critical'
                    : 'Idle'}
                </span>
              </div>
              <div
                className={`text-xl font-bold font-mono tabular-nums mt-1 ${
                  packetLossSeverity === 'critical'
                    ? 'text-red-600'
                    : packetLossSeverity === 'warning'
                    ? 'text-amber-700'
                    : 'text-slate-900'
                }`}
              >
                {packetLossPct !== null ? `${packetLossPct.toFixed(2)}%` : '—'}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                {packetsLost.toLocaleString()} lost / {packetsReceived.toLocaleString()} rx pkts
              </div>
            </div>

            {/* Jitter & Signaling Latency */}
            <div className="p-3 rounded-lg bg-[#F8F9FA] border border-slate-200">
              <div className="text-[11px] font-medium text-slate-500">RTP Jitter / RTT</div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {jitterMs !== null ? `${jitterMs.toFixed(1)} ms` : '—'}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                Signaling RTT: {latencyMs !== null ? `${latencyMs} ms` : '—'}
              </div>
            </div>

            {/* Registration Mode */}
            <div className="p-3 rounded-lg bg-[#F8F9FA] border border-slate-200">
              <div className="text-[11px] font-medium text-slate-500">Peering / Auth State</div>
              <div className="text-sm font-semibold text-slate-900 mt-1.5">
                {status?.trunk.authMode === 'sip_digest'
                  ? 'SIP Digest Auth'
                  : 'IP Whitelist'}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {gatewayOnline
                  ? `Bridge active · ${activeCalls} live call${activeCalls === 1 ? '' : 's'}`
                  : 'Polling every 5s'}
              </div>
            </div>

            {/* Recent Packet Loss Trend Bars */}
            <div className="p-3 rounded-lg bg-[#F8F9FA] border border-slate-200 flex flex-col justify-between">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-500">Loss Trend (12 samples)</span>
                <span className="font-mono text-[10px] text-slate-400">20ms frames</span>
              </div>
              <div className="flex items-end gap-1 h-8 mt-2">
                {Array.from({ length: 12 }).map((_, idx) => {
                  const sampleOffset = 12 - packetLossHistory.length;
                  const sample =
                    idx >= sampleOffset ? packetLossHistory[idx - sampleOffset] : null;
                  const heightClass =
                    sample === null
                      ? 'h-1.5'
                      : sample < 0.5
                      ? 'h-2'
                      : sample < 1
                      ? 'h-3'
                      : sample <= 2
                      ? 'h-4'
                      : sample <= 3
                      ? 'h-6'
                      : 'h-8';
                  const barColor =
                    sample === null
                      ? 'bg-slate-200'
                      : sample < 1
                      ? 'bg-emerald-500'
                      : sample <= 3
                      ? 'bg-amber-500'
                      : 'bg-red-500';
                  return (
                    <div
                      key={idx}
                      title={
                        sample === null
                          ? 'No media sample yet'
                          : `Packet loss: ${sample.toFixed(2)}%`
                      }
                      className={`flex-1 rounded-xs transition-all ${heightClass} ${barColor}`}
                    />
                  );
                })}
              </div>
            </div>
          </div>

          {/* Diagnostic Hint Row when Failed, Registering, or High Packet Loss */}
          {(sipConnectionStatus === 'Failed' ||
            sipConnectionStatus === 'Registering' ||
            packetLossSeverity === 'warning' ||
            packetLossSeverity === 'critical') && (
            <div
              className={`flex items-start gap-2 p-3 rounded-lg border text-xs ${
                sipConnectionStatus === 'Failed' || packetLossSeverity === 'critical'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                {gateway?.lastError ? (
                  <span>{gateway.lastError}</span>
                ) : sipConnectionStatus === 'Registering' ? (
                  <span>
                    Waiting for your Indian telephony provider (Exotel, Plivo, Tata Smartflo, or TeleCMI) to connect or send a live call stream. Click{' '}
                    <strong>Check Registration</strong> to validate trunk settings.
                  </span>
                ) : (
                  <span>
                    Elevated RTP packet loss ({packetLossPct?.toFixed(2)}%) detected on SIP audio stream. Check uplink saturation, QoS DSCP EF (46), or Asterisk server CPU load.
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Status KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-xs text-slate-500">Assigned DIDs</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
              {dids.filter((d) => d.enabled).length}
              <span className="text-xs font-normal text-slate-400 ml-1.5">
                / {dids.length} total
              </span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-xs text-slate-500">Concurrent SIP Channels</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
              {activeCalls}
              <span className="text-xs font-normal text-slate-400 ml-1.5">
                / {status?.trunk.maxChannels ?? 30} ch
              </span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-xs text-slate-500">Audio Wire Codec</div>
            <div className="text-lg font-bold font-mono text-slate-900 mt-1 uppercase">
              {status?.trunk.preferredCodec === 'alaw'
                ? 'G.711 A-law'
                : status?.trunk.preferredCodec === 'ulaw'
                ? 'G.711 u-law'
                : status?.trunk.preferredCodec === 'pcm8'
                ? 'PCM 8 kHz'
                : 'PCM 16 kHz'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Auto-transcoded to Gemini 16/24 kHz
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-xs text-slate-500">Bridge Security</div>
            <div className="flex items-center gap-1.5 mt-1.5">
              <ShieldCheck
                className={`w-4 h-4 ${
                  status?.bridgeProtected ? 'text-emerald-600' : 'text-amber-500'
                }`}
              />
              <span className="text-xs font-semibold text-slate-900">
                {status?.bridgeProtected ? 'SIP_BRIDGE_TOKEN Active' : 'Set SIP_BRIDGE_TOKEN'}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              {status?.bridgeProtected
                ? 'Timing-safe header verification active'
                : 'Add in Settings -> Secrets before live use'}
            </div>
          </div>
        </div>

        {/* Feedback Banners */}
        {errorBanner && (
          <div className="flex items-start gap-2.5 p-3.5 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorBanner}</span>
          </div>
        )}
        {successBanner && (
          <div className="flex items-start gap-2.5 p-3.5 rounded-lg border border-emerald-200 bg-emerald-50 text-xs text-emerald-800">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{successBanner}</span>
          </div>
        )}

        {/* Section 1: DID Numbers -> AI Agent Routing Table */}
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                SIP DID Numbers &amp; AI Agent Routing
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Bind each DID number to a specific AI voice agent. Incoming calls are automatically routed by called DID number.
              </p>
            </div>
          </div>

          {/* Add New DID Form */}
          <form
            onSubmit={handleAddDid}
            className="p-4 rounded-lg bg-[#F8F9FA] border border-slate-200 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  DID Number
                </label>
                <input
                  type="text"
                  required
                  value={newDidNumber}
                  onChange={(e) => setNewDidNumber(e.target.value)}
                  placeholder="+91 44 6123 4500"
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Line Label
                </label>
                <input
                  type="text"
                  value={newDidLabel}
                  onChange={(e) => setNewDidLabel(e.target.value)}
                  placeholder="e.g. Vellore Order Support"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Department
                </label>
                <input
                  type="text"
                  value={newDidDept}
                  onChange={(e) => setNewDidDept(e.target.value)}
                  placeholder="Support / Sales / Billing"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Assign AI Agent
                </label>
                <select
                  value={newDidAgentId}
                  onChange={(e) => setNewDidAgentId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB]"
                >
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.voice})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-4 text-xs text-slate-700">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newDidInbound}
                    onChange={(e) => setNewDidInbound(e.target.checked)}
                    className="rounded border-slate-300 text-[#2563EB]"
                  />
                  Allow Inbound
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newDidOutbound}
                    onChange={(e) => setNewDidOutbound(e.target.checked)}
                    className="rounded border-slate-300 text-[#2563EB]"
                  />
                  Allow Outbound Caller ID
                </label>
              </div>

              <button
                type="submit"
                disabled={addingDid || !newDidNumber.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
              >
                {addingDid ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                Bind DID Number
              </button>
            </div>
          </form>

          {/* Bound DIDs Table */}
          {dids.length === 0 ? (
            <div className="py-7 px-4 text-center rounded-lg border border-dashed border-slate-200 bg-[#F8F9FA]">
              <p className="text-xs font-medium text-slate-700">
                No DID numbers added yet.
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Add one or more SIP Trunk DIDs above to map incoming lines to different AI agents (unmatched calls route to your default fallback agent).
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <th className="py-2.5 px-3 font-medium">DID Number</th>
                    <th className="py-2.5 px-3 font-medium">Label &amp; Dept</th>
                    <th className="py-2.5 px-3 font-medium">Assigned AI Agent</th>
                    <th className="py-2.5 px-3 font-medium">Direction</th>
                    <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dids.map((did) => {
                    const isBusy = busyDidId === did.id;
                    const linkedAgent = agents.find((a) => a.id === did.agentId);
                    return (
                      <tr
                        key={did.id}
                        className={did.enabled ? 'bg-white' : 'bg-slate-50/70 opacity-70'}
                      >
                        <td className="py-3 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {did.didNumber}
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-medium text-slate-900">{did.label}</div>
                          <div className="text-[11px] text-slate-500">{did.department}</div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2">
                            <AgentAvatar
                              name={did.agentName}
                              avatarUrl={linkedAgent?.avatarUrl}
                              size="sm"
                            />
                            <select
                              disabled={isBusy}
                              value={did.agentId}
                              onChange={(e) =>
                                void handleReassignDidAgent(did, e.target.value)
                              }
                              className="px-2 py-1 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-[#2563EB]"
                            >
                              {agents.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.name} ({a.voice})
                                </option>
                              ))}
                            </select>
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5 text-[11px]">
                            {did.allowInbound && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                                <PhoneIncoming className="w-3 h-3" /> In
                              </span>
                            )}
                            {did.allowOutbound && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <PhoneOutgoing className="w-3 h-3" /> Out
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleDid(did)}
                              className={`px-2 py-1 text-[11px] font-medium rounded border ${
                                did.enabled
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                  : 'border-slate-200 bg-white text-slate-600'
                              }`}
                            >
                              {did.enabled ? 'Active' : 'Paused'}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              title="Remove DID"
                              onClick={() => void handleDeleteDid(did)}
                              className="p-1.5 rounded border border-slate-200 text-slate-500 hover:text-red-600 hover:bg-red-50 hover:border-red-200"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Test DID Routing Simulator */}
          <form
            onSubmit={handleTestDidRoute}
            className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1 border-t border-slate-100"
          >
            <input
              type="text"
              value={testDidInput}
              onChange={(e) => setTestDidInput(e.target.value)}
              placeholder="Verify DID routing (e.g. 04461234500 or +914461234500)..."
              className="flex-1 px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
            />
            <button
              type="submit"
              disabled={testingRoute || !testDidInput.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-45 shrink-0"
            >
              {testingRoute ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Search className="w-3.5 h-3.5" />
              )}
              Test DID Route
            </button>
          </form>

          {routeTestResult && (
            <div className="p-3 rounded-lg bg-blue-50/70 border border-blue-200 text-xs flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-slate-600">Incoming call to </span>
                <span className="font-mono font-semibold text-slate-900">
                  {routeTestResult.didQuery}
                </span>
                <span className="text-slate-600"> routes to </span>
                <strong className="text-slate-900">
                  {routeTestResult.agent.name} ({routeTestResult.agent.voice})
                </strong>
                <span className="text-slate-500">
                  {' '}
                  via{' '}
                  {routeTestResult.routeSource === 'did_match'
                    ? `exact DID match (${routeTestResult.matchedDid?.label})`
                    : 'default trunk fallback agent'}
                  .
                </span>
              </div>
              <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-white border border-blue-200 text-blue-800 uppercase">
                {routeTestResult.codec}
              </span>
            </div>
          )}
        </div>

        {/* Section 2: SIP Trunk Profile + Outbound Dialer */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* SIP Trunk Peering Configuration */}
          <form
            onSubmit={handleSaveTrunk}
            className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Network className="w-4 h-4 text-[#2563EB]" />
                  SIP Trunk Peering Profile
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Enter your TeleCMI PIOPIY (Testsip) or cloud SIP trunk peering details.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Trunk Label
                </label>
                <input
                  type="text"
                  value={trunkName}
                  onChange={(e) => setTrunkName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Region / Telecom Circle
                </label>
                <select
                  value={circle}
                  onChange={(e) => setCircle(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                >
                  {TELECOM_REGIONS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  SBC / Signaling Host or IP
                </label>
                <input
                  type="text"
                  value={sbcHost}
                  onChange={(e) => setSbcHost(e.target.value)}
                  placeholder="e.g. mum.piopiy.com or sin.piopiy.com"
                  className="w-full px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    SIP Port
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={sbcPort}
                    onChange={(e) => setSbcPort(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Transport
                  </label>
                  <select
                    value={transport}
                    onChange={(e) => setTransport(e.target.value as SipTransportProtocol)}
                    className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                  >
                    <option value="UDP">UDP (Default)</option>
                    <option value="TCP">TCP</option>
                    <option value="TLS">TLS</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  SIP Realm / Domain
                </label>
                <input
                  type="text"
                  value={sipDomain}
                  onChange={(e) => setSipDomain(e.target.value)}
                  placeholder="your_namespace.piopiy.io"
                  className="w-full px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Pilot Number (CLI)
                </label>
                <input
                  type="text"
                  value={pilotNumber}
                  onChange={(e) => setPilotNumber(e.target.value)}
                  placeholder="+91 44 6123 4500"
                  className="w-full px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Authentication Mode
                </label>
                <select
                  value={authMode}
                  onChange={(e) => setAuthMode(e.target.value as SipAuthMode)}
                  className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                >
                  <option value="ip_whitelist">IP Whitelisting (Static Public IPv4)</option>
                  <option value="sip_digest">SIP Digest Auth (Username + Password)</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Wire Codec
                  </label>
                  <select
                    value={preferredCodec}
                    onChange={(e) => setPreferredCodec(e.target.value as SipAudioCodec)}
                    className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                  >
                    <option value="alaw">G.711 A-law (PCMA)</option>
                    <option value="ulaw">G.711 u-law</option>
                    <option value="pcm8">PCM 8 kHz</option>
                    <option value="pcm16">PCM 16 kHz</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Max Channels
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={maxChannels}
                    onChange={(e) => setMaxChannels(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Default Fallback AI Agent (for unmapped DIDs)
              </label>
              <select
                value={defaultAgentId}
                onChange={(e) => setDefaultAgentId(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} — {a.role || a.voice}
                  </option>
                ))}
              </select>
            </div>

            {authMode === 'sip_digest' && (
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
                SIP Digest credentials are kept strictly on the server. Add{' '}
                <code className="font-mono text-slate-900">SIP_TRUNK_USERNAME</code> and{' '}
                <code className="font-mono text-slate-900">SIP_TRUNK_PASSWORD</code> in{' '}
                <strong>Settings → Secrets</strong> (Status:{' '}
                <strong className={status?.hasSipDigestCredentials ? 'text-emerald-700' : 'text-amber-700'}>
                  {status?.hasSipDigestCredentials ? 'Configured' : 'Not set yet'}
                </strong>
                ).
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="min-h-[20px]">
                {trunkSaveFeedback && (
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                      trunkSaveFeedback.type === 'success' ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {trunkSaveFeedback.type === 'success' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    )}
                    {trunkSaveFeedback.message}
                  </span>
                )}
              </div>
              <button
                type="submit"
                disabled={savingTrunk}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                {savingTrunk ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                Save Trunk Settings
              </button>
            </div>
          </form>

          {/* Outbound SIP Dialer */}
          <form
            onSubmit={handleOutboundCall}
            className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 flex flex-col justify-between"
          >
            <div className="space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <PhoneOutgoing className="w-4 h-4 text-[#2563EB]" />
                  Outbound SIP Call
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Place an outbound AI call using your SIP Trunk Caller ID via your SIP gateway.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Caller ID (From DID)
                </label>
                <select
                  value={outboundFromDid}
                  onChange={(e) => setOutboundFromDid(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                >
                  {dids.filter((d) => d.enabled && d.allowOutbound).length > 0 ? (
                    dids
                      .filter((d) => d.enabled && d.allowOutbound)
                      .map((d) => (
                        <option key={d.id} value={d.didNumber}>
                          {d.didNumber} ({d.label})
                        </option>
                      ))
                  ) : (
                    <option value={pilotNumber}>
                      {pilotNumber ? `${pilotNumber} (Pilot)` : 'Add a DID or Pilot Number first'}
                    </option>
                  )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  AI Agent
                </label>
                <select
                  value={outboundAgentId}
                  onChange={(e) => setOutboundAgentId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                >
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.voice})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Destination Number
                </label>
                <input
                  type="tel"
                  required
                  value={outboundTo}
                  onChange={(e) => setOutboundTo(e.target.value)}
                  placeholder="+91 98401 12233"
                  className="w-full px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>

              <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
                Outbound Route:{' '}
                <strong
                  className={
                    status?.hasOutboundGatewayUrl ||
                    (status?.gateway?.online && status?.gateway?.gatewayType === 'asterisk')
                      ? 'text-emerald-700'
                      : 'text-amber-700'
                  }
                >
                  {status?.hasOutboundGatewayUrl
                    ? 'SIP_GATEWAY_WEBHOOK_URL ready'
                    : status?.gateway?.online && status?.gateway?.gatewayType === 'asterisk'
                    ? 'Local Asterisk SIP Bridge ready'
                    : 'Start sip-bridge or set SIP_GATEWAY_WEBHOOK_URL'}
                </strong>
              </div>
            </div>

            <button
              type="submit"
              disabled={dialing || !outboundTo.trim()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              {dialing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <PhoneCall className="w-3.5 h-3.5" />
              )}
              Dial via SIP Trunk
            </button>
          </form>
        </div>

        {/* Section 3: Indian Number & Cloud Voice Connection Methods (No Asterisk/FreeSWITCH) */}
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Server className="w-4 h-4 text-[#2563EB]" />
                Indian Number Direct Connection (No Asterisk / FreeSWITCH Needed)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Connect TeleCMI PIOPIY SIP Trunk (Testsip), Indian Cloud Voice providers (Exotel, Plivo India, Tata Smartflo, Airtel IQ), or a plug-and-play GSM/FXO box.
              </p>
            </div>
          </div>

          {/* Copyable Indian Cloud Voice Endpoints */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {[
              {
                key: 'exotel',
                label: 'Exotel India Voicebot URL (GET)',
                value: exotelConnectUrl,
              },
              {
                key: 'plivo',
                label: 'Plivo India Answer XML URL',
                value: plivoAnswerUrl,
              },
              {
                key: 'smartflo',
                label: 'Tata Smartflo / Airtel IQ Stream',
                value: smartfloAnswerUrl,
              },
            ].map((ep) => (
              <div
                key={ep.key}
                className="p-3 rounded-lg bg-[#F8F9FA] border border-slate-200 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-600">{ep.label}</span>
                  <button
                    type="button"
                    onClick={() => void handleCopy(ep.key, ep.value)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2563EB] hover:underline"
                  >
                    {copiedKey === ep.key ? (
                      <>
                        <Check className="w-3 h-3" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" /> Copy
                      </>
                    )}
                  </button>
                </div>
                <div className="text-[11px] font-mono text-slate-800 truncate">{ep.value}</div>
              </div>
            ))}
          </div>

          {/* Indian Provider Setup Tabs */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {[
                  { id: 'piopiy_sip' as const, label: 'PIOPIY SIP (Testsip)' },
                  { id: 'exotel' as const, label: 'Exotel India (+91)' },
                  { id: 'plivo' as const, label: 'Plivo India XML' },
                  { id: 'smartflo' as const, label: 'Tata Smartflo / Airtel IQ' },
                  { id: 'hardware_gw' as const, label: 'SIM / FXO Box' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setConfigTab(t.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      configTab === t.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => void handleCopy(`cfg-${configTab}`, activeConfigSnippet)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              >
                {copiedKey === `cfg-${configTab}` ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" /> Copied Guide
                  </>
                ) : (
                  <>
                    <Terminal className="w-3.5 h-3.5" /> Copy Setup
                  </>
                )}
              </button>
            </div>

            {configTab === 'piopiy_sip' && (
              <div className="rounded-lg border border-slate-200 bg-[#F8F9FA] p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900">
                      TeleCMI PIOPIY SIP Trunk Configurator (Testsip)
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Matches official spec: E.164 dialing, G.711 PCMA/PCMU, RFC 2833/4733 DTMF (PT 101), 20ms ptime. Never store SIP passwords in client code — use{' '}
                      <code className="font-mono text-slate-700">{'${PIOPIY_SIP_PASSWORD}'}</code> on your VPS.
                    </p>
                  </div>

                  <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                    <button
                      type="button"
                      onClick={() => {
                        setPiopiyMode('registration');
                        setPiopiySbc('mum.piopiy.com');
                      }}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                        piopiyMode === 'registration'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Registration (Dynamic IP)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPiopiyMode('ip_whitelist');
                        if (piopiySbc === 'mum.piopiy.com') setPiopiySbc('sin.piopiy.com');
                      }}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                        piopiyMode === 'ip_whitelist'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Unregistered (IP Whitelist)
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-slate-600">
                      {piopiyMode === 'registration' ? 'Outbound Proxy / SBC' : 'Regional SBC Host'}
                    </span>
                    <select
                      value={piopiySbc}
                      onChange={(e) =>
                        setPiopiySbc(
                          e.target.value as 'mum.piopiy.com' | 'sin.piopiy.com' | 'bom.piopiy.com'
                        )
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
                    >
                      <option value="mum.piopiy.com">mum.piopiy.com:5060 (Mumbai Reg)</option>
                      <option value="sin.piopiy.com">sin.piopiy.com:5060 (Singapore IP)</option>
                      <option value="bom.piopiy.com">bom.piopiy.com:5060 (Mumbai IP)</option>
                    </select>
                  </label>

                  {piopiyMode === 'registration' ? (
                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-slate-600">
                        Namespace (Realm: .piopiy.io)
                      </span>
                      <input
                        type="text"
                        value={piopiyNamespace}
                        onChange={(e) => setPiopiyNamespace(e.target.value)}
                        placeholder="your_namespace"
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
                      />
                    </label>
                  ) : (
                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-slate-600">
                        Whitelisted Static Public IPv4
                      </span>
                      <input
                        type="text"
                        value={piopiyStaticIp}
                        onChange={(e) => setPiopiyStaticIp(e.target.value)}
                        placeholder="e.g. 203.0.113.10"
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
                      />
                    </label>
                  )}

                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-slate-600">
                      {piopiyMode === 'registration'
                        ? 'SIP Username (no @domain)'
                        : 'X-Piopiy-Username Header'}
                    </span>
                    <input
                      type="text"
                      value={piopiyUsername}
                      onChange={(e) => setPiopiyUsername(e.target.value)}
                      placeholder="your_sip_username"
                      className={`w-full px-2.5 py-1.5 text-xs font-mono bg-white border rounded-md text-slate-900 focus:outline-none focus:ring-2 ${
                        piopiyUsernameHasAt
                          ? 'border-amber-400 focus:ring-amber-500/20 focus:border-amber-500'
                          : 'border-slate-200 focus:ring-blue-500/20 focus:border-[#2563EB]'
                      }`}
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-slate-600">
                      Caller ID / DID (E.164)
                    </span>
                    <input
                      type="text"
                      value={piopiyCallerId}
                      onChange={(e) => setPiopiyCallerId(e.target.value)}
                      placeholder={`+${cleanPilot}`}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-slate-600">Audio Codec</span>
                    <select
                      value={piopiyCodec}
                      onChange={(e) => setPiopiyCodec(e.target.value as 'alaw' | 'ulaw')}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
                    >
                      <option value="alaw">PCMA (alaw — India standard)</option>
                      <option value="ulaw">PCMU (ulaw — 8 kHz)</option>
                    </select>
                  </label>

                  <div className="flex items-end gap-2">
                    <label className="space-y-1 flex-1">
                      <span className="text-[11px] font-medium text-slate-600">Transport</span>
                      <select
                        value={piopiyTransport}
                        onChange={(e) => setPiopiyTransport(e.target.value as 'UDP' | 'TCP')}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
                      >
                        <option value="UDP">UDP (5060)</option>
                        <option value="TCP">TCP (5060)</option>
                      </select>
                    </label>
                    <button
                      type="button"
                      disabled={savingPiopiy}
                      onClick={() => void handleApplyPiopiyToTrunk()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#2563EB] text-white hover:bg-blue-700 disabled:opacity-60 transition-colors shrink-0"
                    >
                      {savingPiopiy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      {savingPiopiy ? 'Saving...' : 'Save & Apply'}
                    </button>
                  </div>
                </div>

                {piopiyFeedback && (
                  <div
                    className={`flex items-start gap-2 rounded-md border px-3 py-2 text-[11px] ${
                      piopiyFeedback.type === 'success'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-red-200 bg-red-50 text-red-900'
                    }`}
                  >
                    {piopiyFeedback.type === 'success' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                    )}
                    <span>{piopiyFeedback.message}</span>
                  </div>
                )}

                {piopiyUsernameHasAt && (
                  <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      Remove <code className="font-mono font-semibold">@domain</code> from SIP Username.
                      PIOPIY URL-encodes <code className="font-mono">@</code> as{' '}
                      <code className="font-mono">%40</code>, which causes{' '}
                      <strong>401 Unauthorized</strong>. The snippet below automatically stripped it to{' '}
                      <code className="font-mono font-semibold">{cleanPiopiyUser}</code>.
                    </span>
                  </div>
                )}

                <div className="rounded-md border border-slate-200 bg-white overflow-x-auto">
                  <table className="w-full text-[11px] text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-3 py-1.5 font-semibold whitespace-nowrap">SIP Code</th>
                        <th className="px-3 py-1.5 font-semibold">Official PIOPIY Cause &amp; Fix</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700">
                      <tr>
                        <td className="px-3 py-1.5 font-mono font-medium text-slate-900 whitespace-nowrap">401 Unauthorized</td>
                        <td className="px-3 py-1.5">Wrong SIP password or <code className="font-mono">@domain</code> inside Username (<code className="font-mono">%40</code> encoding). Keep Username and Realm separate.</td>
                      </tr>
                      <tr>
                        <td className="px-3 py-1.5 font-mono font-medium text-slate-900 whitespace-nowrap">403 Forbidden</td>
                        <td className="px-3 py-1.5">Trunk not enabled for registration or insufficient account balance in TeleCMI dashboard.</td>
                      </tr>
                      <tr>
                        <td className="px-3 py-1.5 font-mono font-medium text-slate-900 whitespace-nowrap">407 Proxy Auth</td>
                        <td className="px-3 py-1.5">Outbound Digest challenge ignored. Ensure <code className="font-mono">outbound_auth</code> is attached on the endpoint.</td>
                      </tr>
                      <tr>
                        <td className="px-3 py-1.5 font-mono font-medium text-slate-900 whitespace-nowrap">407 Invalid IP</td>
                        <td className="px-3 py-1.5">Source public IPv4 is not whitelisted under your PIOPIY SIP trunk settings.</td>
                      </tr>
                      <tr>
                        <td className="px-3 py-1.5 font-mono font-medium text-slate-900 whitespace-nowrap">484 Incomplete</td>
                        <td className="px-3 py-1.5">Dialed number is missing digits or country code. Always send E.164 (<code className="font-mono">+919876543210</code> or <code className="font-mono">919876543210</code>).</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <pre className="p-4 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono leading-relaxed overflow-x-auto max-h-80">
              {activeConfigSnippet}
            </pre>
          </div>
        </div>

        {/* Section 4: Recent SIP Calls */}
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Recent SIP Trunk Calls ({status?.recentCalls.length ?? 0})
          </h2>

          {!status || status.recentCalls.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">
              No live calls recorded yet. Once Exotel, Plivo India, Tata Smartflo, or your PIOPIY SIP Trunk connects to{' '}
              <code className="font-mono text-slate-700">/ws/sip-bridge</code>, calls appear here and in Call Recordings automatically.
            </p>
          ) : (
            <div className="space-y-2">
              {status.recentCalls.map((call) => {
                const expanded = expandedCallId === call.id;
                return (
                  <div
                    key={call.id}
                    className="border border-slate-200 rounded-lg p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-slate-900">
                          {call.didNumber}
                        </span>
                        <span className="text-slate-400">←</span>
                        <span className="font-mono text-slate-700">{call.from}</span>
                        <span className="px-2 py-0.5 text-[11px] rounded bg-slate-100 text-slate-700 font-medium">
                          {call.agentName}
                        </span>
                        <span className="px-1.5 py-0.5 text-[10px] font-mono uppercase rounded border border-slate-200 text-slate-600">
                          {call.codec}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-[11px] text-slate-500">
                        <span className="font-mono">{formatDuration(call.durationSeconds)}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCallId((prev) => (prev === call.id ? null : call.id))
                          }
                          className="text-[#2563EB] hover:underline font-medium"
                        >
                          {expanded ? 'Hide Transcript' : `Transcript (${call.transcript.length})`}
                        </button>
                      </div>
                    </div>

                    {expanded && (
                      <div className="pt-2 border-t border-slate-100 space-y-1.5 text-xs">
                        {call.transcript.length === 0 ? (
                          <p className="text-slate-500">No transcript entries recorded.</p>
                        ) : (
                          call.transcript.map((t) => (
                            <div key={t.id} className="flex gap-2">
                              <span className="font-mono text-[10px] uppercase text-slate-400 w-12 shrink-0 pt-0.5">
                                {t.role}
                              </span>
                              <span className="text-slate-800">{t.text}</span>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
