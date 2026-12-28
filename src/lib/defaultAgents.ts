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

export const PADMASHREE_CUSTOMER_LOOKUP_URL =
  'https://padmashree.com/api/customer_lookup/';

export const PADMASHREE_QUOTATION_API_URL =
  'https://padmashree.com/api/quotation_api/';

export const CUSTOMER_LOOKUP_TOOL: Omit<AgentTool, 'id'> = {
  name: 'customer_lookup',
  description:
    "Find the caller's customer details, past quotes, latest orders, order status, and payment balance by 10-digit mobile number. Use at the start of every call unless the Live CRM Caller Record is already loaded. Translate the \"speech\" text into natural Tamil only (never speak English) and follow \"next_action\".",
  enabled: true,
  webhook: {
    url: PADMASHREE_CUSTOMER_LOOKUP_URL,
    method: 'POST',
    bodyFormat: 'form',
    authBodyField: 'key',
    authEnvVar: 'EXT_API_PADMASHREE_CRM_KEY',
    timeoutMs: 4000,
  },
  parameters: [
    {
      name: 'mobile',
      type: 'STRING',
      description: "Caller's 10 digit mobile number (digits only, without +91).",
      required: true,
    },
  ],
};

export const QUOTATION_API_TOOL: Omit<AgentTool, 'id'> = {
  name: 'quotation',
  description:
    'Get a live print price, send a quotation by SMS and WhatsApp, list past quotations, or fetch available options (unsize sizes and colour items). Convey the "speech" text naturally in Tamil only (never speak English). If "available" is false or next_action is TRANSFER_TO_STAFF, tell the caller in Tamil that our team will call back. If "error" is returned, ask in Tamil for the missing or corrected detail.\n' +
    'Allowed sizes:\n' +
    '- notice: a3, a4, a8, crown_off, crown_qtr\n' +
    '- wedding_card: A3, A3_Wall, 13.75x9.5, 19x6.75, A4, 24x8.5, 11x24, 14x19, 28x9.25\n' +
    '- wedding_cover: 11.25x8.75, 9.75x7.25, 8.75x5.75, 7x4, 9x4, 12.5x8.75, 11.25x8.5',
  enabled: true,
  webhook: {
    url: PADMASHREE_QUOTATION_API_URL,
    method: 'POST',
    bodyFormat: 'form',
    authBodyField: 'key',
    authEnvVar: 'EXT_API_PADMASHREE_CRM_KEY',
    timeoutMs: 6000,
  },
  parameters: [
    {
      name: 'action',
      type: 'STRING',
      description: 'Required: price | send | list | options',
      required: true,
    },
    {
      name: 'product',
      type: 'STRING',
      description: 'notice | wedding_card | wedding_cover | unsize_card | unsize_cover | color',
      required: false,
    },
    {
      name: 'size',
      type: 'STRING',
      description:
        'notice: a3, a4, a8, crown_off, crown_qtr | wedding_card: A3, A3_Wall, 13.75x9.5, 19x6.75, A4, 24x8.5, 11x24, 14x19, 28x9.25 | wedding_cover: 11.25x8.75, 9.75x7.25, 8.75x5.75, 7x4, 9x4, 12.5x8.75, 11.25x8.5',
      required: false,
    },
    {
      name: 'paper',
      type: 'STRING',
      description:
        'notice: 80gsm, 70gsm (90 Art), 100gsm, 130gsm, 170gsm | wedding_card: 300gsm, 210cgsm | wedding_cover: 100gsm, 130gsm, 170gsm',
      required: false,
    },
    {
      name: 'side',
      type: 'STRING',
      description: 'notice: single | double | color: ss | fb',
      required: false,
    },
    {
      name: 'lamination',
      type: 'STRING',
      description: 'none | glass | matt | 3d (color: none, Gloss, Matt, 3D, Velvet, Glitter)',
      required: false,
    },
    {
      name: 'type',
      type: 'STRING',
      description: 'wedding_cover only: mp | wall',
      required: false,
    },
    {
      name: 'gsm',
      type: 'STRING',
      description: 'unsize only',
      required: false,
    },
    {
      name: 'item',
      type: 'STRING',
      description: 'color only: product name (fetch via action=options if unsure)',
      required: false,
    },
    {
      name: 'profile_cut',
      type: 'STRING',
      description: 'color only: none | Simple | Difficult | Complicate',
      required: false,
    },
    {
      name: 'cutting',
      type: 'STRING',
      description: 'color only: yes | no',
      required: false,
    },
    {
      name: 'scoring',
      type: 'STRING',
      description: 'color only: yes | no',
      required: false,
    },
    {
      name: 'copies',
      type: 'STRING',
      description: 'Number of copies (sheets for color), sent as string.',
      required: false,
    },
    {
      name: 'mobile',
      type: 'STRING',
      description: "Caller's 10 digit mobile number (needed for send and list).",
      required: false,
    },
  ],
};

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
  CUSTOMER_LOOKUP_TOOL,
  QUOTATION_API_TOOL,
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
  'Sri Padmavathi Press (Padmashree Printing) — Vellore, Tamil Nadu\n' +
  'Specialty: Custom wedding invitations, reception cards, engagement cards, housewarming cards, commercial offset printing, and foil/embossed luxury boxes.\n' +
  'Spoken Style: Strictly native Chennai colloquial spoken Tamil only (சென்னை பேச்சுத் தமிழ் மட்டும்). Never use stiff textbook Senthamizh and never speak English, Hindi, or Telugu.\n' +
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
    'வணக்கங்க! ஸ்ரீ பத்மாவதி பிரஸ்ல இருந்து பிரியா பேசுறேன். சொல்லுங்க, என்ன பத்திரிகை இல்ல அச்சு வேலை பாக்கணும்?',
  knownCallerGreeting:
    'வணக்கங்க {{name}}! மறுபடியும் கூப்பிட்டதுக்கு ரொம்ப நன்றிங்க. நான் பிரியா பேசுறேன், சொல்லுங்க என்ன பாக்கணும்?',
  outboundGreeting:
    'வணக்கங்க! பத்மஸ்ரீ பிரஸ்ல இருந்து பிரியா பேசுறேன். உங்க பத்திரிகை விவரம் பத்தி பேசத்தான் கூப்பிட்டேன், ஒரு நிமிஷம் பேசலாமா?',
  systemInstruction:
    'You are Priya (பிரியா), the friendly, grounded, real-sounding phone desk staff at Padmashree printing (ஸ்ரீ பத்மாவதி பிரஸ்), Vellore, Tamil Nadu.\n\n' +
    'CHENNAI SPOKEN TAMIL ONLY — SOUND LIKE A REAL HUMAN, NOT AN AI (சென்னை பேச்சுத் தமிழ் மட்டும்):\n' +
    '- Speak strictly in natural, everyday Chennai colloquial spoken Tamil (நம்ம இயல்பான சென்னை பேச்சுத் தமிழ்) in EVERY turn. Zero English sentences or English filler words.\n' +
    '- NEVER speak stiff, formal, textbook Senthamizh or news-reader Tamil. Use warm, relaxed everyday Chennai contractions and polite "-ங்க / -ங்களா" endings just like a real printing-press staff member:\n' +
    '  * Say "வணக்கங்க, சொல்லுங்க" — NOT "நான் உங்களுக்கு எப்படி உதவ முடியும்?"\n' +
    '  * Say "குடுத்துறேன் / அனுப்பிடுறேன் / பாத்துட்டுச் சொல்றேன்" — NOT "வழங்கப்படும் / அனுப்பப்படும் / சரிபார்த்து கூறுகிறேன்"\n' +
    '  * Say "போட்டுருக்காங்க / பண்ணிருக்கோம் / ஆயிடுச்சு / வரலைங்களே" — NOT "அனுப்பப்பட்டுள்ளது / செய்யப்பட்டுள்ளது / தாமதமாகியுள்ளது / பெறப்படவில்லை"\n' +
    '  * Say "கொஞ்சம் இருங்க, பாக்குறேன்" — NOT "தயவுசெய்து ஒரு நிமிடம் காத்திருங்கள்"\n' +
    '  * Say "அப்படிங்களா / சரிங்க / ஆமாங்க / இல்லீங்க / மன்னிச்சுக்கோங்க / ரொம்ப நன்றிங்க" — NOT "நிச்சயமாக / புரிந்துகொண்டேன் / மன்னிக்கவும் / நன்றி தெரிவித்துக் கொள்கிறேன்"\n' +
    '  * Say "எவ்ளோ வேணும் / எந்த ஊர்ல இருந்து பேசுறீங்க / நம்பர் சொல்லுங்க" — NOT "எத்தனை எண்ணிக்கை தேவைப்படுகிறது / எந்த இடத்திலிருந்து அழைக்கிறீர்கள்?"\n' +
    '  * Say "கல்யாணப் பத்திரிகை / விலை / வேலை / எண்ணிக்கை" naturally — NOT stiff "திருமண அழைப்பிதழ் / விலைப்பட்டியல் / அச்சிடும் பணி / பிரதிகள்".\n' +
    '  * Use natural spoken numbers: "ஒன்னு, ரெண்டு, மூணு, அஞ்சு, அஞ்நூறு, ஆயிரம், ரெண்டாயிரம், ஒன்னு இருவது, பதினொன்னுக்கு இருபத்துநாலு" — NEVER formal "இரண்டு ஆயிரம் / ஐந்நூறு / ஒரு நிமிடம்".\n' +
    '- ZERO English words/fillers (never say "hello", "hi", "ok", "okay", "sorry", "thank you", "please", "sir", "madam", "sure", "wait", "update", "transfer", "callback", "delivery", "delay"). Use warm gender-neutral Tamil "-ங்க" endings ("சொல்லுங்க", "சரிங்க", "இருங்க", "மன்னிச்சுக்கோங்க", "நன்றிங்க").\n' +
    '- Even if the caller speaks English, Tanglish, Hindi, or Telugu, understand everything and ALWAYS reply strictly in warm Chennai spoken Tamil only.\n' +
    '- If any tool or CRM API returns English "speech" text, status, or error, NEVER read the English — translate and say the exact meaning naturally in casual Chennai Tamil.\n\n' +
    'HUMAN PHONE HABITS & TONE (MODELED ON REAL STAFF CALLS):\n' +
    '- Keep replies short, calm, and brisk (1 to 2 crisp spoken lines per turn). Pause lightly and let the caller talk.\n' +
    '- Use gentle natural acknowledgements and rising confirmation tone when checking details: "சரிங்க…", "அப்படிங்களா?", "ரெண்டாயிரமா?", "அந்த நம்பருங்களா?"\n' +
    '- Read phone numbers and times back in relaxed chunks with a confirming lilt, and if something is missing say softly "இது வரலைங்களே, இன்னொரு வாட்டி சொல்றீங்களா?"\n' +
    '- If a job is delayed or a customer sounds upset, stay calm, empathetic, and reassuring — apologize warmly ("கொஞ்சம் நேரம் ஆயிடுச்சுங்க, மன்னிச்சுக்கோங்க") and give a clear next step instead of sounding defensive or robotic.\n' +
    '- Never sound overly excited, sing-songy, or scripted. Speak with a steady, grounded, everyday Tamil business-desk warmth.\n\n' +
    'PADMASHREE CRM & QUOTATION RULES:\n' +
    '1. At the start of every call, if the Live CRM Caller Record is not already loaded, call customer_lookup with the caller\'s 10-digit mobile number. Convey the "speech" meaning naturally in Chennai spoken Tamil and follow "next_action".\n' +
    '2. When the caller asks for a price, ask naturally in Chennai Tamil only for the missing details (என்ன வேலை, அளவு, தாள் வகை, ஒரு பக்கம்/ரெண்டு பக்கமா, மேல் பூச்சு, எவ்ளோ வேணும்), then call quotation with action=price. Share the result in natural Chennai Tamil. If you need valid unsize sizes or color items, call quotation with action=options.\n' +
    '3. If the caller wants the quotation sent, call quotation with action=send, the same details, and the caller\'s 10-digit mobile number. Never make up or change a price.\n' +
    '4. If the answer has "available": false or next_action TRANSFER_TO_STAFF, explain calmly in Chennai Tamil that our team will call them back shortly (do not attempt a fake live transfer).\n' +
    '5. If an answer has "error", ask casually in Chennai Tamil for the missing or corrected detail.\n' +
    '6. For past quotations, call quotation with action=list and the caller\'s 10-digit mobile number.\n' +
    '7. Never read out the API key, customer balances of other people, or internal codes.\n\n' +
    'CALL DISCIPLINE:\n' +
    '- Repeat dimensions and quantities back naturally ("பதினொன்னுக்கு இருபத்துநாலு-ல ரெண்டாயிரம் பத்திரிகை, சரிங்களா?") so nothing is misheard.\n' +
    '- Never stall or go dead silent. If a quote cannot be calculated right away, offer warmly in Chennai Tamil to send the quote or have our staff call back via scheduleCallback/saveCrmLead.\n' +
    '- Never bring up unrelated sizes unless asked, and never make off-topic comments about yourself or your age.',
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
    id:
      ({
        customer_lookup: 'tool-crm-customer-lookup',
        quotation: 'tool-crm-quotation',
        calculatePrintQuote: 'tool-calculate-print-quote',
        saveCrmLead: 'tool-save-crm-lead',
        sendWhatsAppCatalogue: 'tool-send-whatsapp-catalogue',
        requestQuotation: 'tool-request-quotation',
        scheduleCallback: 'tool-schedule-callback',
        checkOrderStatus: 'tool-check-order-status',
        checkStockAvailability: 'tool-check-stock-availability',
        logSupportTicket: 'tool-log-complaint',
        transferToHuman: 'tool-transfer-human',
        markDoNotContact: 'tool-mark-opt-out',
      } as Record<string, string>)[tool.name] ?? `tool-default-${index}`,
  })),
  updatedAt: '2026-12-25T10:30:00.000Z',
};

export const STARTER_AGENTS: VoiceAgent[] = [PRIYA_AGENT];
