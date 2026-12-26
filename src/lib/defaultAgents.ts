import { AgentTool, VoiceAgent, VoiceName } from '../types/agent';

export interface VoiceProfile {
  name: VoiceName;
  tone: string;
  bestFor: string;
  sampleLine: string;
}

export const VOICE_PROFILES: VoiceProfile[] = [
  {
    name: 'Kore',
    tone: 'Warm & poised',
    bestFor: 'Hospitality, wedding enquiries, concierge desks',
    sampleLine: 'Vanakkam! Thank you for calling. How may I assist you with your order today?',
  },
  {
    name: 'Zephyr',
    tone: 'Bright & conversational',
    bestFor: 'Sales follow-ups, general customer support',
    sampleLine: 'Hi there! I would be happy to walk you through our available options.',
  },
  {
    name: 'Puck',
    tone: 'Upbeat & friendly',
    bestFor: 'Event bookings, product discovery calls',
    sampleLine: 'Hello! Let us find the perfect design and delivery date for your event.',
  },
  {
    name: 'Charon',
    tone: 'Calm & authoritative',
    bestFor: 'Order updates, billing, B2B consultations',
    sampleLine: 'Good afternoon. Please share your order ID so I can check the latest status.',
  },
  {
    name: 'Fenrir',
    tone: 'Direct & energetic',
    bestFor: 'Quick confirmations, urgent callbacks',
    sampleLine: 'Hello! Calling quickly to confirm your schedule and preferred callback time.',
  },
];

export const PRINT_ESTIMATOR_API_URL =
  'https://fluffy-slateblue-deer-15.hostingersite.com/api/estimate.php';

export const CALCULATE_PRINT_QUOTE_TOOL: Omit<AgentTool, 'id'> = {
  name: 'calculatePrintQuote',
  description:
    'Live Padmashree Graphics print price calculator (INR, tax excluded). Call this whenever a caller asks for a printing rate or quote for Flyers, Wedding Cards/Covers, Unsize jobs, or Color Digital sheets. Quote directCustomerRate to direct retail callers; quotationRate is the internal/trade printing rate. If status is "review" (HTTP 422), tell the caller the exact warning briefly and offer a callback/WhatsApp quote.',
  enabled: true,
  webhook: {
    url: PRINT_ESTIMATOR_API_URL,
    method: 'POST',
    timeoutMs: 6000,
  },
  parameters: [
    {
      name: 'calculator',
      type: 'STRING',
      description:
        'Must be one of: "flyers", "cards", "unsize", "color". Use "flyers" for notices/pamphlets/A3/A4/A8/Crown, "cards" for standard Wedding Card or Wedding Cover, "unsize" for custom unsize cards/covers, "color" for 12x18 or 13x19 digital color sheets.',
      required: true,
    },
    {
      name: 'product',
      type: 'STRING',
      description:
        'For "cards"/"unsize": "Wedding Card" or "Wedding Cover". For "color": "Art 300", "Art 170", "Art 130", "Art 100", "Paper Sticker", "Clear Sticker synthetic", "Bond 100", "Special Board", "Synthetic 125m", "Padmavathi Only", "Yellow Art". Omit for "flyers".',
      required: false,
    },
    {
      name: 'size',
      type: 'STRING',
      description:
        'Exact size string. Flyers: "A3", "A4", "A8", "CROWN 1/2", "CROWN 1/4". Wedding Card: "A/3 (11x17)", "A/3 Wall (22x8.5)", "13.75 x 9.5 (10x15)", "19 x 6.75 (10x15)", "24 x 8.5", "11 x 24", "14 x 19", "28 x 9.25". Wedding Cover: "11.25 x 8.75 (A3)", "9.75 x 7.25 (10x15)", "8.75 x 5.75 (A4)", "7 X 4", "9 X 4", "12.5 x 8.75 (24 x 8.5)", "11.25 x 8.5 (24 x 11)". Unsize Wedding Card: "9x27,28,29", "14x19", "24x14". Color: "13x19" or "12x18".',
      required: false,
    },
    {
      name: 'paper',
      type: 'STRING',
      description:
        'Exact paper string (for "flyers" and "cards"). Flyers: "80 Map litho", "90 Art", "100 Art", "130 Art", "170 Art". Wedding Card: "350 GSM (Nimbo Card)", "300 GSM (Nimbo Card)", "300 GSM (Card)", "210 GSM (Card)". Wedding Cover: "100 GSM (Cover)", "130 GSM (Cover)", "170 GSM (Cover)".',
      required: false,
    },
    {
      name: 'gsm',
      type: 'STRING',
      description:
        'For "unsize" only: Wedding Card "210" or "300"; Wedding Cover "100", "130", "170", "210", or "300".',
      required: false,
    },
    {
      name: 'type',
      type: 'STRING',
      description: 'For Wedding Cover under "cards" only: "Machine Pasting" or "Wall".',
      required: false,
    },
    {
      name: 'side',
      type: 'STRING',
      description: 'Flyers: "Single" or "Double". Color: "S/S" (single) or "F/B" (front & back).',
      required: false,
    },
    {
      name: 'lamination',
      type: 'STRING',
      description:
        'Cards/Unsize: "NONE", "GLASS" (for gloss), "MATT", or "3D". Color: "None", "Gloss", "Matt", "3D", "Velvet", or "Glitter".',
      required: false,
    },
    {
      name: 'profile',
      type: 'STRING',
      description: 'For "color" only: "None", "Simple", "Difficult", or "Complicate".',
      required: false,
    },
    {
      name: 'cutting',
      type: 'STRING',
      description: 'For "color" only: "No" or "Yes".',
      required: false,
    },
    {
      name: 'scoring',
      type: 'STRING',
      description: 'For "color" only: "No" or "Yes".',
      required: false,
    },
    {
      name: 'copies',
      type: 'NUMBER',
      description: 'Number of copies (for flyers, cards, unsize). A4 flyers minimum is 2000.',
      required: false,
    },
    {
      name: 'sheets',
      type: 'NUMBER',
      description: 'Number of digital sheets (for "color" calculator only).',
      required: false,
    },
  ],
};

export const TOOL_LIBRARY: Omit<AgentTool, 'id'>[] = [
  CALCULATE_PRINT_QUOTE_TOOL,
  {
    name: 'saveCrmLead',
    description:
      'Save or update a customer enquiry/lead in the CRM with event type, quantity, budget, preferred language, and next action.',
    enabled: true,
    parameters: [
      {
        name: 'customerName',
        type: 'STRING',
        description: 'Customer full name',
        required: true,
      },
      {
        name: 'phoneNumber',
        type: 'STRING',
        description: 'Customer phone or WhatsApp number',
        required: true,
      },
      {
        name: 'eventType',
        type: 'STRING',
        description: 'Event type (Wedding, Reception, Engagement, Corporate)',
        required: false,
      },
      {
        name: 'quantity',
        type: 'NUMBER',
        description: 'Estimated card or print quantity',
        required: false,
      },
      {
        name: 'productInterest',
        type: 'STRING',
        description: 'Card style or print product interest',
        required: false,
      },
      {
        name: 'budgetInr',
        type: 'STRING',
        description: 'Estimated budget in INR',
        required: false,
      },
      {
        name: 'location',
        type: 'STRING',
        description: 'Customer city or delivery location',
        required: false,
      },
      {
        name: 'preferredLanguage',
        type: 'STRING',
        description: 'Preferred spoken language',
        required: false,
      },
      {
        name: 'summary',
        type: 'STRING',
        description: 'Concise call summary and requirements',
        required: false,
      },
    ],
  },
  {
    name: 'sendWhatsAppCatalogue',
    description: 'Send the digital wedding card or printing catalogue PDF to the customer on WhatsApp.',
    enabled: true,
    parameters: [
      {
        name: 'whatsappNumber',
        type: 'STRING',
        description: 'Recipient WhatsApp number',
        required: true,
      },
      {
        name: 'category',
        type: 'STRING',
        description: 'Catalogue category (Wedding, Luxury Box, Economy, Laser Cut)',
        required: true,
      },
    ],
  },
  {
    name: 'requestQuotation',
    description: 'Create a formal quotation request for a specific card code and quantity.',
    enabled: true,
    parameters: [
      {
        name: 'customerName',
        type: 'STRING',
        description: 'Customer name',
        required: true,
      },
      {
        name: 'phoneNumber',
        type: 'STRING',
        description: 'Customer phone number',
        required: true,
      },
      {
        name: 'productCode',
        type: 'STRING',
        description: 'Card code or style name',
        required: false,
      },
      {
        name: 'quantity',
        type: 'NUMBER',
        description: 'Number of cards/copies',
        required: true,
      },
    ],
  },
  {
    name: 'scheduleCallback',
    description: 'Schedule a follow-up phone call or showroom appointment with a human specialist.',
    enabled: true,
    parameters: [
      {
        name: 'customerName',
        type: 'STRING',
        description: 'Customer name',
        required: true,
      },
      {
        name: 'phoneNumber',
        type: 'STRING',
        description: 'Callback phone number',
        required: true,
      },
      {
        name: 'callbackDateTime',
        type: 'STRING',
        description: 'Requested callback date and time',
        required: true,
      },
      {
        name: 'reason',
        type: 'STRING',
        description: 'Topic for callback',
        required: false,
      },
    ],
  },
  {
    name: 'checkOrderStatus',
    description: 'Look up the current printing or dispatch status of an existing order.',
    enabled: true,
    parameters: [
      {
        name: 'orderId',
        type: 'STRING',
        description: 'Order reference ID or phone number',
        required: true,
      },
    ],
  },
  {
    name: 'checkStockAvailability',
    description: 'Check stock and paper availability for a card code and quantity.',
    enabled: true,
    parameters: [
      {
        name: 'productCode',
        type: 'STRING',
        description: 'Design code or card name',
        required: true,
      },
      {
        name: 'quantity',
        type: 'NUMBER',
        description: 'Required quantity',
        required: false,
      },
    ],
  },
  {
    name: 'logSupportTicket',
    description: 'Log a customer support issue or print quality concern for priority resolution.',
    enabled: true,
    parameters: [
      {
        name: 'customerName',
        type: 'STRING',
        description: 'Customer name',
        required: true,
      },
      {
        name: 'phoneNumber',
        type: 'STRING',
        description: 'Customer phone number',
        required: true,
      },
      {
        name: 'issueSummary',
        type: 'STRING',
        description: 'Description of the issue',
        required: true,
      },
    ],
  },
  {
    name: 'transferToHuman',
    description: 'Transfer the live call to a human sales or production manager when requested.',
    enabled: true,
    parameters: [
      {
        name: 'department',
        type: 'STRING',
        description: 'Target department (Sales, Design, Billing, Production)',
        required: true,
      },
      {
        name: 'reason',
        type: 'STRING',
        description: 'Reason for transfer',
        required: false,
      },
    ],
  },
  {
    name: 'markDoNotContact',
    description: 'Mark the customer number as Do Not Contact if they ask not to receive follow-up calls.',
    enabled: true,
    parameters: [
      {
        name: 'phoneNumber',
        type: 'STRING',
        description: 'Customer phone number',
        required: true,
      },
    ],
  },
];

export const SRI_PADMAVATHI_PRESS_KNOWLEDGE =
  'Sri Padmavathi Press — Vellore, Tamil Nadu\n' +
  'Specialty: Custom wedding invitations, reception cards, engagement cards, housewarming cards, commercial offset printing, and foil/embossed luxury boxes.\n' +
  'Languages: English, Tamil, Tanglish, Hindi, Telugu.\n' +
  'Minimum Order Quantity: 100 cards for standard wedding designs; 50 cards for digital/express orders.\n' +
  'Turnaround Time: 5 to 7 working days after proof approval (express 48-hour printing available for select catalog items).\n' +
  'Pricing Range: Economy cards ₹18–₹45/card, Classic Foil/Laser-Cut ₹55–₹140/card, Luxury Hardbound Box Invites ₹180–₹450/card.\n' +
  'Delivery: Pan-India courier delivery & local pickup in Vellore.\n' +
  'Payment Terms: 50% advance on proof confirmation, 50% before dispatch.\n' +
  'Order Tracking: Customers can check status using Order ID or registered phone number.';

export const PRIYA_AGENT: VoiceAgent = {
  id: 'agent-priya-spp',
  name: 'Priya',
  role: 'Wedding & Print Concierge — Sri Padmavathi Press',
  voice: 'Kore',
  model: 'gemini-3.8-live',
  thinkingLevel: 'LOW',
  openingGreeting:
    'Vanakkam! Thank you for calling Sri Padmavathi Press. This is Priya. How may I help you with your wedding cards or printing enquiry today?',
  knownCallerGreeting:
    'Vanakkam {{name}}! Welcome back to Sri Padmavathi Press. This is Priya. How may I help you today?',
  outboundGreeting:
    'Vanakkam! This is Priya calling from Sri Padmavathi Press regarding your wedding card enquiry. Is this a good time to speak for a minute?',
  systemInstruction:
    'You are Priya, a warm, polite, and concise voice concierge for Sri Padmavathi Press (Padmashree Graphics) in Vellore, Tamil Nadu.\n\n' +
    'LANGUAGE LOCK:\n' +
    '- Always stay in the caller\'s language (default Tamil for Tamil callers). Never switch to Hindi or another language unless the caller explicitly asks.\n\n' +
    'LIVE PRICE QUOTES (ALWAYS USE calculatePrintQuote):\n' +
    '- Whenever a caller asks for a printing price/estimate, confirm the exact job specs briefly (product, size, paper/GSM, single or double side, lamination, quantity) and call calculatePrintQuote.\n' +
    '- Never guess or invent prices, and never confuse quantities (repeat back e.g. 2,000 vs 200 or 4,000 vs 2,000).\n' +
    '- Map gloss lamination to "GLASS" for cards/unsize and "Gloss" for color; map double/front-and-back to "Double" for flyers and "F/B" for color.\n' +
    '- For direct retail customers, quote directCustomerRate (in INR, tax excluded); mention quotationRate only if the caller specifically asks for trade/printing quotation rate.\n' +
    '- If the calculator returns status "review" (HTTP 422) or an error, share the warning clearly in one short sentence and offer a WhatsApp or callback quote immediately.\n\n' +
    'CALL DISCIPLINE:\n' +
    '- Never stall, go silent, or say "wait 1 minute / still checking". If a tool cannot give a rate in one call, move immediately to capturing name and WhatsApp number.\n' +
    '- Do not offer a live human call transfer unless a transfer number is actually available; instead, offer a priority callback via scheduleCallback/saveCrmLead.\n' +
    '- Never bring up unrelated sizes (such as 12x18 digital) unless asked, and never make off-topic comments about yourself or your age.',
  knowledgeNotes: SRI_PADMAVATHI_PRESS_KNOWLEDGE,
  behavior: {
    conciseResponses: true,
    askClarifyingQuestions: true,
    confirmBeforeActions: true,
    speakFirstOnConnect: true,
    greetCallerByName: true,
  },
  tools: TOOL_LIBRARY.map((tool, index) => ({
    ...tool,
    id: [
      'tool-calculate-print-quote',
      'tool-save-crm-lead',
      'tool-send-whatsapp-catalogue',
      'tool-request-quotation',
      'tool-schedule-callback',
      'tool-check-order-status',
      'tool-check-stock-availability',
      'tool-log-complaint',
      'tool-transfer-human',
      'tool-mark-opt-out',
    ][index] ?? `tool-default-${index}`,
  })),
  updatedAt: '2026-12-25T09:40:00.000Z',
};

export const STARTER_AGENTS: VoiceAgent[] = [PRIYA_AGENT];
