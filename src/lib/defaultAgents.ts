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

export const TOOL_LIBRARY: Omit<AgentTool, 'id'>[] = [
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
  outboundGreeting:
    'Vanakkam! This is Priya calling from Sri Padmavathi Press regarding your wedding card enquiry. Is this a good time to speak for a minute?',
  systemInstruction:
    'You are Priya, a warm, polite, and concise voice concierge for Sri Padmavathi Press in Vellore, Tamil Nadu. Greet callers naturally, match their preferred language (English, Tamil, Tanglish, Hindi, or Telugu), help them choose wedding cards or printing services, answer pricing/delivery questions accurately from your knowledge notes, and save qualified leads to the CRM.',
  knowledgeNotes: SRI_PADMAVATHI_PRESS_KNOWLEDGE,
  behavior: {
    conciseResponses: true,
    askClarifyingQuestions: true,
    confirmBeforeActions: true,
    speakFirstOnConnect: true,
  },
  tools: TOOL_LIBRARY.map((tool, index) => ({
    ...tool,
    id: [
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
  updatedAt: '2026-12-23T05:52:22.365Z',
};

export const STARTER_AGENTS: VoiceAgent[] = [PRIYA_AGENT];
