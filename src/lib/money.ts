/** LibreChat: 1000 tokenCredits = $0.001, so 1,000,000 tokenCredits = $1. */
export const CREDITS_PER_USD = 1_000_000;

export function creditsToUsd(credits: number): number {
  return credits / CREDITS_PER_USD;
}

export function usdToCredits(usd: number): number {
  return Math.round(usd * CREDITS_PER_USD);
}

/** Two decimals normally; more for sub-cent amounts so small spend does not read as $0.00. */
export function formatUsd(usd: number): string {
  const abs = Math.abs(usd);
  const digits = abs === 0 || abs >= 0.01 ? 2 : abs >= 0.0001 ? 4 : 6;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(usd);
}

export function formatCredits(credits: number): string {
  return formatUsd(creditsToUsd(credits));
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat("en-US").format(n);
}

export function formatCompact(n: number): string {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}
