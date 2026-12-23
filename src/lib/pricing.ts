import { PricingConfig, TokenUsage } from '../types/agent';

export const EMPTY_TOKEN_USAGE: TokenUsage = {
  inputTextTokens: 0,
  inputAudioTokens: 0,
  outputTextTokens: 0,
  outputAudioTokens: 0,
  thoughtsTokens: 0,
  cachedTokens: 0,
  totalInputTokens: 0,
  totalOutputTokens: 0,
  totalTokens: 0,
};

/**
 * Default Gemini Live API paid-tier pricing (USD per 1M tokens) and INR conversion.
 * Users can adjust the USD->INR exchange rate and TeleCMI per-minute rate anytime in Usage & Billing.
 */
export const DEFAULT_PRICING_CONFIG: PricingConfig = {
  usdToInr: 85.5,
  textInputPer1MUsd: 0.75,
  audioInputPer1MUsd: 3.0,
  textOutputPer1MUsd: 4.5,
  audioOutputPer1MUsd: 12.0,
  telecmiPerMinInr: 0.85,
};

export interface CallCostBreakdown {
  inputCostUsd: number;
  outputCostUsd: number;
  aiCostUsd: number;
  inputCostInr: number;
  outputCostInr: number;
  aiCostInr: number;
  telephonyCostInr: number;
  totalCostInr: number;
}

export function calculateCallCost(
  usage: TokenUsage | undefined,
  durationSeconds: number,
  channel: 'web' | 'telecmi',
  pricing: PricingConfig = DEFAULT_PRICING_CONFIG
): CallCostBreakdown {
  const safeUsage = usage ?? EMPTY_TOKEN_USAGE;

  const hasInputModalitySplit =
    safeUsage.inputAudioTokens > 0 || safeUsage.inputTextTokens > 0;
  const effectiveAudioIn = hasInputModalitySplit
    ? safeUsage.inputAudioTokens
    : safeUsage.totalInputTokens;
  const effectiveTextIn = hasInputModalitySplit ? safeUsage.inputTextTokens : 0;

  const hasOutputModalitySplit =
    safeUsage.outputAudioTokens > 0 || safeUsage.outputTextTokens > 0;
  const effectiveAudioOut = hasOutputModalitySplit
    ? safeUsage.outputAudioTokens
    : safeUsage.totalOutputTokens;
  const effectiveTextOut = hasOutputModalitySplit
    ? safeUsage.outputTextTokens
    : 0;

  const inputCostUsd =
    (effectiveAudioIn / 1_000_000) * pricing.audioInputPer1MUsd +
    (effectiveTextIn / 1_000_000) * pricing.textInputPer1MUsd;

  const outputCostUsd =
    (effectiveAudioOut / 1_000_000) * pricing.audioOutputPer1MUsd +
    ((effectiveTextOut + safeUsage.thoughtsTokens) / 1_000_000) *
      pricing.textOutputPer1MUsd;

  const aiCostUsd = inputCostUsd + outputCostUsd;
  const inputCostInr = inputCostUsd * pricing.usdToInr;
  const outputCostInr = outputCostUsd * pricing.usdToInr;
  const aiCostInr = aiCostUsd * pricing.usdToInr;

  const telephonyCostInr =
    channel === 'telecmi' && durationSeconds > 0
      ? (durationSeconds / 60) * pricing.telecmiPerMinInr
      : 0;

  return {
    inputCostUsd,
    outputCostUsd,
    aiCostUsd,
    inputCostInr,
    outputCostInr,
    aiCostInr,
    telephonyCostInr,
    totalCostInr: aiCostInr + telephonyCostInr,
  };
}

export function formatInr(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) {
    return '₹0.00';
  }
  const decimals = amount < 1 ? 3 : 2;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: decimals,
  }).format(amount);
}

export function formatUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) {
    return '$0.0000';
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: amount < 0.01 ? 4 : 3,
    maximumFractionDigits: 4,
  }).format(amount);
}

export function formatTokens(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0';
  return new Intl.NumberFormat('en-IN').format(Math.round(count));
}
