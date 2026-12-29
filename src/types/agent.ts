export type VoiceName = 'Zephyr' | 'Kore' | 'Puck' | 'Charon' | 'Fenrir';

export type VoiceEngineId = 'gemini-live' | 'sarvam';

export type SarvamSpeaker =
  | 'priya'
  | 'kavitha'
  | 'shruti'
  | 'ritu'
  | 'pooja'
  | 'roopa'
  | 'shubh'
  | 'gokul'
  | 'vijay'
  | 'mani';

export type LiveModelId = 'gemini-3.8-live' | 'gemini-3.8-live-extended-thinking';

export type ThinkingLevelOption = 'LOW' | 'MEDIUM' | 'HIGH';

export interface ToolParameter {
  name: string;
  type: 'STRING' | 'NUMBER' | 'BOOLEAN';
  description: string;
  required: boolean;
}

export type ToolWebhookMethod = 'POST' | 'GET';
export type ToolWebhookBodyFormat = 'json' | 'form';

export interface AgentToolWebhookConfig {
  url: string;
  method: ToolWebhookMethod;
  /** POST request body encoding ('json' default, or 'form' for application/x-www-form-urlencoded). */
  bodyFormat?: ToolWebhookBodyFormat;
  /** Optional header name for API authentication (e.g. X-API-Key or Authorization). */
  authHeaderName?: string;
  /** Optional fixed body/form/query field name for API authentication (e.g. key). */
  authBodyField?: string;
  /** Server-side .env variable name holding the secret (must start with CALCULATOR_, TOOL_API_, ESTIMATOR_, or EXT_API_). */
  authEnvVar?: string;
  /** Timeout in milliseconds (clamped 1000-8000, default 5000). */
  timeoutMs?: number;
}

export interface AgentTool {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  parameters: ToolParameter[];
  webhook?: AgentToolWebhookConfig;
}

export interface AgentBehavior {
  conciseResponses: boolean;
  askClarifyingQuestions: boolean;
  confirmBeforeActions: boolean;
  speakFirstOnConnect: boolean;
  greetCallerByName?: boolean;
  autoEndCall?: boolean;
  endCallDelaySeconds?: number;
  idleTimeoutSeconds?: number;
}

export interface VoiceAgent {
  id: string;
  name: string;
  role: string;
  avatarUrl?: string;
  voiceEngine?: VoiceEngineId;
  voice: VoiceName;
  sarvamSpeaker?: SarvamSpeaker;
  sarvamLanguageCode?: string;
  sarvamPace?: number;
  model: LiveModelId;
  thinkingLevel: ThinkingLevelOption;
  openingGreeting: string;
  knownCallerGreeting?: string;
  outboundGreeting?: string;
  closingGreeting?: string;
  systemInstruction: string;
  knowledgeNotes: string;
  behavior: AgentBehavior;
  tools: AgentTool[];
  updatedAt: string;
}

export interface TranscriptEntry {
  id: string;
  role: 'user' | 'agent' | 'tool';
  text: string;
  timestamp: string;
  toolName?: string;
  toolArgs?: Record<string, unknown>;
  toolResult?: Record<string, unknown>;
}

export interface TokenUsage {
  inputTextTokens: number;
  inputAudioTokens: number;
  outputTextTokens: number;
  outputAudioTokens: number;
  thoughtsTokens: number;
  cachedTokens: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
}

export interface PricingConfig {
  usdToInr: number;
  textInputPer1MUsd: number;
  audioInputPer1MUsd: number;
  textOutputPer1MUsd: number;
  audioOutputPer1MUsd: number;
  telecmiPerMinInr: number;
}

export type CallOverviewStatus = 'pending' | 'ready' | 'failed';

export interface CallOverview {
  headline: string;
  summary: string;
  customerIntent: string;
  language: string;
  sentiment: 'Positive' | 'Neutral' | 'Cautious' | 'Negative';
  outcome: string;
  keyPoints: string[];
  actionItems: string[];
  customerDetails?: {
    name?: string;
    phone?: string;
    eventOrTopic?: string;
    quantityOrBudget?: string;
  };
  generatedAt: string;
}

export interface CallSessionRecord {
  id: string;
  channel?: 'web' | 'telecmi';
  direction?: 'inbound' | 'outbound';
  from?: string;
  to?: string;
  agentId: string;
  agentName: string;
  voice: VoiceName;
  model: LiveModelId;
  startedAt: string;
  endedAt?: string;
  durationSeconds: number;
  turnCount: number;
  toolCallCount: number;
  usage?: TokenUsage;
  hasRecording?: boolean;
  audioUrl?: string | null;
  recordingBytes?: number;
  fullAudioTranscript?: string;
  overview?: CallOverview | null;
  overviewStatus?: CallOverviewStatus;
  overviewError?: string;
  transcript: TranscriptEntry[];
}

export interface CallRetentionInfo {
  retentionDays: number;
  maxStoredCalls: number;
  sampleRate: number;
  totalCalls: number;
  totalAudioBytes: number;
}

export type TelecmiRegion = 'ind' | 'global';

export interface TelecmiCallLog {
  id: string;
  callId: string;
  direction: 'inbound' | 'outbound';
  from: string;
  to: string;
  agentName: string;
  voice: VoiceName;
  status: 'ringing' | 'live' | 'completed' | 'failed';
  startedAt: string;
  durationSeconds: number;
  sampleRate: number;
  usage?: TokenUsage;
  hasRecording?: boolean;
  audioUrl?: string | null;
  recordingBytes?: number;
  overview?: CallOverview | null;
  overviewStatus?: CallOverviewStatus;
  transcript: TranscriptEntry[];
}

export interface TelecmiStatusResponse {
  configured: boolean;
  hasAppId: boolean;
  appIdFormat?: 'numeric' | 'uuid' | 'invalid' | 'missing';
  hasSecret: boolean;
  hasPhoneNumber: boolean;
  phoneNumberDisplay: string | null;
  region: TelecmiRegion;
  webhookProtected: boolean;
  publicBaseUrl: string;
  answerUrl: string;
  eventUrl: string;
  streamWsUrl: string;
  boundAgent: {
    id: string;
    name: string;
    role: string;
    voice: VoiceName;
    model: LiveModelId;
  } | null;
  recentCalls: TelecmiCallLog[];
}

export type CallControlMode = 'ai' | 'transfer_requested' | 'human';

export interface ActiveCallSnapshot {
  id: string;
  channel: 'web' | 'telecmi';
  direction: 'inbound' | 'outbound';
  from: string;
  to: string;
  agentId: string;
  agentName: string;
  voice: VoiceName;
  model: LiveModelId;
  startedAt: string;
  status: 'connecting' | 'live';
  activity: 'listening' | 'speaking' | 'thinking';
  turnCount: number;
  toolCallCount: number;
  lastUtterance: string;
  usage: TokenUsage;
  controlMode?: CallControlMode;
  operatorName?: string | null;
  transferReason?: string | null;
  transferDepartment?: string | null;
  transferRequestedAt?: string | null;
  callerName?: string | null;
  canTakeOver?: boolean;
  monitorCount?: number;
  fallbackStatus?: 'idle' | 'scheduled' | 'triggered';
  fallbackTargetPhone?: string | null;
  crmInfo?: LiveCallerCrmInfo | null;
}

export interface LiveCallerCrmInfo {
  status: 'hit' | 'miss' | 'skip' | 'error';
  mobile: string;
  name: string | null;
  speech: string | null;
  nextAction: string | null;
  raw: Record<string, unknown> | null;
  fetchedAt: string;
}

export type OperatorRole = 'admin' | 'operator';

export type WorkspaceViewId =
  | 'operations'
  | 'leads'
  | 'customers'
  | 'studio'
  | 'telecmi'
  | 'sip_trunk'
  | 'billing'
  | 'history'
  | 'settings';

export interface OperatorAuthStatus {
  authRequired: boolean;
  envAdminConfigured: boolean;
  accountCount: number;
  canClaimAdmin: boolean;
}

export interface OperatorSessionInfo {
  userId: string;
  username: string;
  displayName: string;
  role: OperatorRole;
  allowedViews: WorkspaceViewId[];
  source: 'env_admin' | 'account';
  exp: number;
}

export interface StaffAccountPublic {
  id: string;
  username: string;
  displayName: string;
  role: OperatorRole;
  allowedViews: WorkspaceViewId[];
  active: boolean;
  createdAt: string;
}

export interface OperatorSystemStatus {
  envAdminPasscodeSet: boolean;
  geminiKeySet: boolean;
  crmKeySet: boolean;
  telecmiConfigured: boolean;
  sipBridgeTokenSet: boolean;
  httpsDetected: boolean;
}

export interface MobileFallbackSettings {
  enabled: boolean;
  fallbackPhone: string;
  timeoutSeconds: number;
  ringDashboardFirst: boolean;
  afterHoursMessage: string;
  autoCallbackNote: boolean;
  updatedAt: string;
}

export interface MobileFallbackEvent {
  id: string;
  callId: string;
  callerPhone: string;
  callerName: string | null;
  department: string;
  reason: string;
  targetPhone: string;
  trigger: 'no_operator_online' | 'timeout' | 'manual';
  status: 'queued_callback' | 'notified_webhook' | 'failed';
  detail: string;
  createdAt: string;
}

export interface TrafficPoint {
  timestamp: string;
  webConcurrent: number;
  telecmiConcurrent: number;
  totalConcurrent: number;
}

export interface OperationsSnapshot {
  serverTime: string;
  activeCalls: ActiveCallSnapshot[];
  peakConcurrent: number;
  telecmiConfigured: boolean;
  telecmiLineDisplay: string | null;
  boundInboundAgentId: string;
  boundInboundAgentName: string;
  trafficSeries: TrafficPoint[];
}

export type LeadPipelineStage =
  | 'New Lead'
  | 'Contacted'
  | 'Qualified'
  | 'Catalogue Shared'
  | 'Quotation Requested'
  | 'Quotation Shared'
  | 'Callback Scheduled'
  | 'Order Requested'
  | 'Order Confirmed'
  | 'Complaint'
  | 'Not Interested'
  | 'Do Not Contact'
  | 'Closed';

export type LeadPriority = 'Hot' | 'Warm' | 'Cold' | 'Unscored';

export type LeadSyncStatus = 'not_configured' | 'pending' | 'synced' | 'failed';

export interface LeadToolEvent {
  id: string;
  toolName: string;
  referenceId: string;
  timestamp: string;
  summary: string;
}

export interface CustomerLead {
  id: string;
  referenceCode: string;
  customerName: string;
  phoneNumber: string;
  whatsappNumber: string;
  location: string;
  preferredLanguage: string;
  eventType: string;
  eventDate: string;
  requiredDeliveryDate: string;
  productInterest: string;
  productCode: string;
  quantity: number | null;
  budgetInr: string;
  printingRequirements: string;
  pipelineStage: LeadPipelineStage;
  callOutcome: string;
  bantScore: number | null;
  priority: LeadPriority;
  callbackDateTime: string;
  nextAction: string;
  summary: string;
  optedOut: boolean;
  sourceChannel: 'web' | 'telecmi' | 'manual';
  sourceCallId: string | null;
  agentId: string;
  agentName: string;
  toolEvents: LeadToolEvent[];
  syncStatus: LeadSyncStatus;
  lastSyncedAt: string | null;
  lastSyncHttpStatus: number | null;
  lastSyncError: string | null;
  createdAt: string;
  updatedAt: string;
}

export type LeadSyncTargetType = 'google_sheets' | 'crm_webhook' | 'zapier_make';

export interface LeadSyncConfig {
  enabled: boolean;
  targetType: LeadSyncTargetType;
  webhookUrl: string;
  autoSyncOnCapture: boolean;
  customHeaderName: string;
  hasSecretEnv: boolean;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestStatus: number | null;
  lastTestMessage: string | null;
}

export interface LeadSyncDeliveryResult {
  ok: boolean;
  status: number | null;
  latencyMs: number;
  message: string;
  syncedAt: string;
}

export type AutomationDataSourceType =
  | 'google_sheets'
  | 'zoho_crm'
  | 'database'
  | 'meta_lead_form'
  | 'google_lead_form';

export type DatabaseEngineType = 'mysql' | 'mssql' | 'sqlite';

export type AutomationTriggerType =
  | 'sheet_pending_rows'
  | 'zoho_crm_records'
  | 'database_rows'
  | 'meta_lead_form'
  | 'google_lead_form'
  | 'lead_captured'
  | 'call_completed'
  | 'manual_batch';

export type AutomationNodeType =
  | 'sheets_read'
  | 'zoho_read'
  | 'zoho_upsert'
  | 'db_read'
  | 'db_insert'
  | 'db_update'
  | 'meta_leads_read'
  | 'google_leads_read'
  | 'condition'
  | 'telecmi_call'
  | 'save_lead'
  | 'sheets_append'
  | 'sheets_update'
  | 'delay'
  | 'http_webhook';

export type ConditionOperator =
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'is_not_empty'
  | 'is_empty'
  | 'gte'
  | 'lte';

export interface AutomationSourceConfig {
  // Zoho CRM
  zohoModule?: string;
  // External Database (MySQL / MSSQL / SQLite)
  dbEngine?: DatabaseEngineType;
  dbTable?: string;
  dbPrimaryKey?: string;
  // Meta Lead Ads Form
  metaFormId?: string;
  metaPageName?: string;
  // Google Ads Lead Form
  googleFormId?: string;
  googleCampaignName?: string;
}

export interface SourceLeadInboxItem {
  id: string;
  agentId: string;
  source: 'meta_lead_form' | 'google_lead_form';
  externalLeadId: string;
  formId: string;
  campaignName: string;
  adName: string;
  fullName: string;
  phoneNumber: string;
  email: string;
  city: string;
  status: 'Pending' | 'Processed';
  fields: Record<string, string>;
  receivedAt: string;
  isTest: boolean;
}

export interface AgentSourcesStatus {
  agentId: string;
  publicBaseUrl: string;
  zoho: {
    configured: boolean;
    connected: boolean;
    accountsDomain: string;
    apiDomain: string | null;
    callbackUrl: string;
  };
  database: {
    mysqlConfigured: boolean;
    mssqlConfigured: boolean;
    sqliteConfigured: boolean;
    sqliteDefaultReady: boolean;
  };
  metaLeadForm: {
    verifyTokenConfigured: boolean;
    appSecretConfigured: boolean;
    pageTokenConfigured: boolean;
    webhookUrl: string;
    pendingCount: number;
    totalCount: number;
  };
  googleLeadForm: {
    keyConfigured: boolean;
    webhookUrl: string;
    pendingCount: number;
    totalCount: number;
  };
}

export interface AutomationNode {
  id: string;
  type: AutomationNodeType;
  title: string;
  enabled: boolean;
  config: Record<string, string | number | boolean>;
}

export interface AgentAutomationWorkflow {
  id: string;
  agentId: string;
  name: string;
  description: string;
  enabled: boolean;
  sourceType?: AutomationDataSourceType;
  sourceConfig?: AutomationSourceConfig;
  spreadsheetId: string;
  spreadsheetTitle: string;
  sheetName: string;
  triggerType: AutomationTriggerType;
  triggerConfig: Record<string, string | number | boolean>;
  nodes: AutomationNode[];
  lastRunAt: string | null;
  lastRunStatus: 'success' | 'partial' | 'failed' | 'skipped' | null;
  createdAt: string;
  updatedAt: string;
}

export interface AutomationStepLog {
  nodeId: string;
  nodeTitle: string;
  nodeType: AutomationNodeType | 'trigger';
  status: 'success' | 'skipped' | 'failed';
  detail: string;
  durationMs: number;
}

export interface AutomationRunLog {
  id: string;
  workflowId: string;
  workflowName: string;
  agentId: string;
  triggeredBy: 'manual' | 'lead_captured' | 'call_completed';
  status: 'success' | 'partial' | 'failed' | 'skipped';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  itemsProcessed: number;
  stepLogs: AutomationStepLog[];
}

export type KnowledgeSourceType =
  | 'text_note'
  | 'pdf'
  | 'excel'
  | 'url'
  | 'database'
  | 'google_sheets';

export interface AgentKnowledgeSource {
  id: string;
  agentId: string;
  type: KnowledgeSourceType;
  title: string;
  description: string;
  enabled: boolean;
  // Text Note / PDF / URL extracted content
  content?: string;
  charCount: number;
  // PDF / Excel metadata
  fileName?: string;
  fileSizeBytes?: number;
  pageCount?: number;
  // URL metadata
  url?: string;
  // SQL Database metadata (queried live during calls)
  dbEngine?: DatabaseEngineType;
  dbTable?: string;
  dbPrimaryKey?: string;
  dbColumns?: string[];
  dbSearchColumns?: string[];
  // Google Sheets & Excel/CSV metadata (queried live via token or synced/uploaded rows)
  spreadsheetId?: string;
  spreadsheetTitle?: string;
  sheetName?: string;
  sheetNames?: string[];
  sheetHeaders?: string[];
  sheetRowCount?: number;
  sheetRowsPreview?: Record<string, string>[];
  lastSyncedAt: string | null;
  lastError?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeQueryMatch {
  sourceId: string;
  sourceTitle: string;
  sourceType: KnowledgeSourceType;
  mode: 'live_db' | 'live_sheets' | 'synced_sheets' | 'excel_rows' | 'document_excerpt';
  score: number;
  snippet?: string;
  record?: Record<string, string>;
}

export interface KnowledgeQueryResponse {
  query: string;
  sourcesChecked: number;
  matchCount: number;
  matches: KnowledgeQueryMatch[];
  checkedSources: {
    id: string;
    title: string;
    type: KnowledgeSourceType;
    mode: string;
    hits: number;
    error?: string;
  }[];
}

export type SipTransportProtocol = 'UDP' | 'TCP' | 'TLS';
export type SipAuthMode = 'ip_whitelist' | 'sip_digest';
export type SipAudioCodec = 'alaw' | 'ulaw' | 'pcm16' | 'pcm8';

export interface PiopiySipProfile {
  mode: 'registration' | 'ip_whitelist';
  sbcHost: 'mum.piopiy.com' | 'sin.piopiy.com' | 'bom.piopiy.com';
  namespace: string;
  username: string;
  staticPublicIp: string;
  callerId: string;
  codec: 'alaw' | 'ulaw';
  transport: 'UDP' | 'TCP';
}

export interface SipTrunkConfig {
  trunkName: string;
  circle: string;
  sbcHost: string;
  sbcPort: number;
  sipDomain: string;
  transport: SipTransportProtocol;
  authMode: SipAuthMode;
  pilotNumber: string;
  preferredCodec: SipAudioCodec;
  maxChannels: number;
  defaultAgentId: string;
  piopiy?: PiopiySipProfile;
  updatedAt: string;
}

export interface SipDidNumber {
  id: string;
  didNumber: string;
  label: string;
  department: string;
  agentId: string;
  agentName: string;
  agentVoice: VoiceName;
  enabled: boolean;
  allowInbound: boolean;
  allowOutbound: boolean;
  createdAt: string;
  updatedAt: string;
}

export type SipRegistrationState =
  | 'registered'
  | 'ip_peered'
  | 'registering'
  | 'failed'
  | 'offline';

export interface SipGatewayHealth {
  online: boolean;
  gatewayName: string | null;
  gatewayType:
    | 'exotel'
    | 'plivo'
    | 'smartflo'
    | 'hardware_gw'
    | 'asterisk'
    | 'freeswitch'
    | 'custom'
    | null;
  registrationState: SipRegistrationState;
  activeChannels: number;
  lastHeartbeatAt: string | null;
  latencyMs: number | null;
  packetLossPct: number | null;
  packetsReceived: number;
  packetsLost: number;
  jitterMs: number | null;
  lastSipResponseCode: number | null;
  lastError: string | null;
  packetLossHistory: number[];
}

export interface SipCallLog {
  id: string;
  callId: string;
  didNumber: string;
  direction: 'inbound' | 'outbound';
  from: string;
  to: string;
  agentId: string;
  agentName: string;
  voice: VoiceName;
  codec: SipAudioCodec;
  status: 'ringing' | 'live' | 'completed' | 'failed';
  startedAt: string;
  durationSeconds: number;
  usage?: TokenUsage;
  hasRecording?: boolean;
  audioUrl?: string | null;
  transcript: TranscriptEntry[];
}

export interface SipStatusResponse {
  trunk: SipTrunkConfig;
  dids: SipDidNumber[];
  gateway: SipGatewayHealth;
  bridgeProtected: boolean;
  hasSipDigestCredentials: boolean;
  hasOutboundGatewayUrl: boolean;
  publicBaseUrl: string;
  bridgeWsUrl: string;
  resolveDidUrl: string;
  heartbeatUrl: string;
  exotelConnectUrl: string;
  plivoAnswerUrl: string;
  smartfloAnswerUrl: string;
  activeSipCalls: number;
  recentCalls: SipCallLog[];
}


