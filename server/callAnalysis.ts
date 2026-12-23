import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  CallOverview,
  CallSessionRecord,
  TranscriptEntry,
} from '../src/types/agent';
import {
  getStoredCall,
  loadStoredCalls,
  readRecordingBuffer,
  upsertStoredCall,
} from './callRecorder';

const MAX_INLINE_AUDIO_BYTES = 18 * 1024 * 1024; // 18 MB safety cap for inlineData

function createStandardGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not available. Configure your API key in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isTransientApiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('500') ||
    msg.includes('INTERNAL') ||
    msg.includes('DEADLINE_EXCEEDED')
  );
}

function formatReadableError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.error?.message) {
      return String(parsed.error.message);
    }
  } catch {
    // not JSON
  }
  if (raw.includes('high demand') || raw.includes('503')) {
    return 'AI overview service is temporarily busy. Click Regenerate to retry.';
  }
  return raw || 'Unable to analyze call recording.';
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withRetries<T>(
  fn: () => Promise<T>,
  attempts = 3,
  baseDelayMs = 1000
): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1 && isTransientApiError(err)) {
        await sleep(baseDelayMs * Math.pow(2, i));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function formatTranscriptForAnalysis(call: CallSessionRecord): string {
  const lines: string[] = [];

  if (call.transcript.length > 0) {
    for (const entry of call.transcript) {
      if (entry.role === 'tool') {
        lines.push(
          `[${entry.timestamp}] TOOL ${entry.toolName ?? 'tool'}(${JSON.stringify(entry.toolArgs ?? {})}) => ${JSON.stringify(entry.toolResult ?? {})}`
        );
      } else {
        const speaker = entry.role === 'user' ? 'Caller' : call.agentName;
        lines.push(`[${entry.timestamp}] ${speaker}: ${entry.text}`);
      }
    }
  }

  if (call.fullAudioTranscript?.trim()) {
    if (lines.length > 0) {
      lines.push('\n--- Verbatim Audio Recording Transcription ---');
    }
    lines.push(call.fullAudioTranscript.trim());
  }

  return lines.join('\n').trim();
}

/**
 * Transcribes a recorded WAV call using Gemini's dedicated audio transcription model (`gemini-3.5-transcribe`).
 */
export async function transcribeCallAudio(callId: string): Promise<string> {
  const wavBuffer = readRecordingBuffer(callId);
  if (!wavBuffer || wavBuffer.length <= 44) {
    throw new Error('No audio recording is available to transcribe for this call.');
  }
  if (wavBuffer.length > MAX_INLINE_AUDIO_BYTES) {
    throw new Error(
      'Audio recording exceeds the 18 MB inline transcription limit.'
    );
  }

  const ai = createStandardGeminiClient();
  const base64Audio = wavBuffer.toString('base64');

  const response = await withRetries(
    () =>
      ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: 'audio/wav',
                data: base64Audio,
              },
            },
            {
              text: 'Transcribe this recorded voice agent phone call accurately in its original spoken language(s) (such as Tamil, English, or Tanglish). Clearly separate speaker turns when possible.',
            },
          ],
        },
      }),
    3,
    1200
  );

  const text = (response.text ?? '').trim();
  if (!text) {
    throw new Error('Transcription returned empty text.');
  }
  return text;
}

const OVERVIEW_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    headline: {
      type: Type.STRING,
      description:
        'Concise 6 to 12 word headline summarizing the main subject of the call.',
    },
    summary: {
      type: Type.STRING,
      description:
        'Factual 2 to 4 sentence executive overview covering what the caller wanted, what the agent answered, and where things stand.',
    },
    customerIntent: {
      type: Type.STRING,
      description:
        'Primary intent category (e.g., New Enquiry, Price Enquiry, Catalogue Request, Order Tracking, Support, Callback Request, General Enquiry).',
    },
    language: {
      type: Type.STRING,
      description:
        'Detected spoken language(s), e.g., Tamil, English, Tanglish, or Tamil & English.',
    },
    sentiment: {
      type: Type.STRING,
      description:
        'Overall caller tone: exactly one of Positive, Neutral, Cautious, or Negative.',
    },
    outcome: {
      type: Type.STRING,
      description:
        'Short outcome status (e.g., Lead Qualified, Quotation Pending, Callback Scheduled, Resolved, Info Provided, Dropped Early).',
    },
    keyPoints: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '3 to 5 concise factual takeaways from the conversation.',
    },
    actionItems: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        '1 to 4 concrete follow-up actions for the business or sales team.',
    },
    customerName: {
      type: Type.STRING,
      description: 'Caller name if mentioned, otherwise empty string.',
    },
    customerPhone: {
      type: Type.STRING,
      description: 'Caller phone/WhatsApp if mentioned, otherwise empty string.',
    },
    eventOrTopic: {
      type: Type.STRING,
      description:
        'Event type, product interest, or main topic if mentioned, otherwise empty string.',
    },
    quantityOrBudget: {
      type: Type.STRING,
      description:
        'Quantity, pricing, or budget mentioned if any, otherwise empty string.',
    },
  },
  required: [
    'headline',
    'summary',
    'customerIntent',
    'language',
    'sentiment',
    'outcome',
    'keyPoints',
    'actionItems',
  ],
};

/**
 * Generates a structured post-call overview using `gemini-4-hydrogen`,
 * with automatic exponential backoff retry and `gemini-3.1-flash-lite` fallback
 * if the primary model experiences transient 503 high-demand spikes.
 */
export async function generateCallOverview(
  call: CallSessionRecord
): Promise<CallOverview> {
  const transcriptText = formatTranscriptForAnalysis(call);

  if (!transcriptText) {
    return {
      headline: 'Short call with no spoken dialogue captured',
      summary:
        'The voice session ended before any spoken words or transcript turns were captured.',
      customerIntent: 'Incomplete Call',
      language: 'Unknown',
      sentiment: 'Neutral',
      outcome: 'Ended Early',
      keyPoints: ['No conversation turns were recorded during this session.'],
      actionItems: ['Follow up with the caller if an enquiry was expected.'],
      generatedAt: new Date().toISOString(),
    };
  }

  const ai = createStandardGeminiClient();

  const channelInfo =
    call.channel === 'telecmi'
      ? `TeleCMI ${call.direction ?? 'inbound'} phone call (From: ${call.from ?? 'Caller'}, To: ${call.to ?? 'Line'})`
      : `Web voice call (${call.direction ?? 'inbound'})`;

  const prompt = [
    'Analyze the following voice agent call and return a crisp, factual call overview in clear English (preserving any Tamil product terms, customer names, phone numbers, or prices mentioned).',
    `Agent: ${call.agentName} | Channel: ${channelInfo} | Duration: ${call.durationSeconds}s`,
    `Transcript:\n${transcriptText.slice(0, 28000)}`,
  ].join('\n\n');

  let response;
  try {
    response = await withRetries(
      () =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: OVERVIEW_RESPONSE_SCHEMA,
          },
        }),
      2,
      1000
    );
  } catch (primaryErr) {
    if (!isTransientApiError(primaryErr)) {
      throw primaryErr;
    }
    console.warn(
      `Primary overview model busy for ${call.id}; falling back to gemini-3.1-flash-lite`
    );
    response = await withRetries(
      () =>
        ai.models.generateContent({
          model: 'gemini-3.1-flash-lite',
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema: OVERVIEW_RESPONSE_SCHEMA,
          },
        }),
      2,
      1000
    );
  }

  const rawJson = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;

  const rawSentiment = String(parsed.sentiment ?? 'Neutral');
  const sentiment: CallOverview['sentiment'] =
    rawSentiment === 'Positive' ||
    rawSentiment === 'Neutral' ||
    rawSentiment === 'Cautious' ||
    rawSentiment === 'Negative'
      ? rawSentiment
      : 'Neutral';

  const toStringList = (val: unknown): string[] =>
    Array.isArray(val)
      ? val
          .map((item) => String(item ?? '').trim())
          .filter(Boolean)
          .slice(0, 6)
      : [];

  const name = String(parsed.customerName ?? '').trim();
  const phone = String(parsed.customerPhone ?? '').trim();
  const eventOrTopic = String(parsed.eventOrTopic ?? '').trim();
  const quantityOrBudget = String(parsed.quantityOrBudget ?? '').trim();

  const hasCustomerDetails = Boolean(
    name || phone || eventOrTopic || quantityOrBudget
  );

  return {
    headline:
      String(parsed.headline ?? '').trim() || `Call with ${call.agentName}`,
    summary:
      String(parsed.summary ?? '').trim() ||
      'Summary generated from the call transcript.',
    customerIntent:
      String(parsed.customerIntent ?? '').trim() || 'General Enquiry',
    language: String(parsed.language ?? '').trim() || 'Detected automatically',
    sentiment,
    outcome: String(parsed.outcome ?? '').trim() || 'Completed',
    keyPoints: toStringList(parsed.keyPoints),
    actionItems: toStringList(parsed.actionItems),
    ...(hasCustomerDetails
      ? {
          customerDetails: {
            ...(name ? { name } : {}),
            ...(phone ? { phone } : {}),
            ...(eventOrTopic ? { eventOrTopic } : {}),
            ...(quantityOrBudget ? { quantityOrBudget } : {}),
          },
        }
      : {}),
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Runs post-call audio transcription (if requested or live transcript is empty)
 * and generates a structured AI Call Overview, persisting results to disk.
 */
export async function analyzeStoredCall(
  callId: string,
  options: {
    retranscribe?: boolean;
    onUpdate?: (updated: CallSessionRecord) => void;
  } = {}
): Promise<CallSessionRecord | null> {
  const existing = getStoredCall(callId);
  if (!existing) return null;

  const working: CallSessionRecord = {
    ...existing,
    overviewStatus: 'pending',
    overviewError: undefined,
  };
  upsertStoredCall(working);
  options.onUpdate?.(working);

  try {
    const hasSpokenLiveTurns = working.transcript.some(
      (t) => t.role === 'user' || t.role === 'agent'
    );

    if (
      working.hasRecording &&
      (options.retranscribe || (!hasSpokenLiveTurns && !working.fullAudioTranscript))
    ) {
      try {
        const audioTranscript = await transcribeCallAudio(callId);
        working.fullAudioTranscript = audioTranscript;

        if (!hasSpokenLiveTurns) {
          const fallbackEntry: TranscriptEntry = {
            id: `audio-tx-${Date.now()}`,
            role: 'user',
            text: audioTranscript,
            timestamp: new Date(working.startedAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            }),
          };
          working.transcript = [fallbackEntry, ...working.transcript];
          working.turnCount = working.transcript.filter(
            (e) => e.role !== 'tool'
          ).length;
        }
      } catch (txErr) {
        if (options.retranscribe) {
          throw txErr;
        }
        console.error(`Auto audio transcription skipped for ${callId}:`, txErr);
      }
    }

    const overview = await generateCallOverview(working);
    working.overview = overview;
    working.overviewStatus = 'ready';
    working.overviewError = undefined;
    upsertStoredCall(working);
    options.onUpdate?.(working);
    return working;
  } catch (err) {
    const message = formatReadableError(err);
    console.error(`Call analysis failed for ${callId}:`, err);
    working.overviewStatus = 'failed';
    working.overviewError = message;
    upsertStoredCall(working);
    options.onUpdate?.(working);
    return working;
  }
}

/**
 * Re-queues any previously stored calls whose overview was pending or failed
 * (for example, due to a transient 503 spike).
 */
export async function retryIncompleteCallOverviews(): Promise<void> {
  const calls = loadStoredCalls();
  const incomplete = calls
    .filter((c) => !c.overview && (c.overviewStatus === 'pending' || c.overviewStatus === 'failed'))
    .slice(0, 5);

  for (const call of incomplete) {
    await analyzeStoredCall(call.id);
  }
}
