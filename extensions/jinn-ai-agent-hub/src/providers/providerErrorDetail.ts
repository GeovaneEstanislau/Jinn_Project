const MAX_ERROR_DETAIL_LENGTH = 180;

export async function providerErrorDetail(response: Response): Promise<string | undefined> {
  try {
    const body = await response.text();
    if (!body.trim()) return undefined;
    let detail = body;
    try {
      const parsed = JSON.parse(body) as { error?: { message?: unknown }; message?: unknown };
      detail = typeof parsed.error?.message === "string" ? parsed.error.message : typeof parsed.message === "string" ? parsed.message : body;
    } catch { /* Plain-text provider errors are still useful after redaction. */ }
    const sanitized = detail
      .replace(/([?&](?:key|api[_-]?key|token|access_token)=)[^&#\s]+/gi, "$1[redacted]")
      .replace(/\b(key|api[_-]?key|token|access_token)=([^\s,;]+)/gi, "$1=[redacted]")
      .replace(/\b(bearer|x-api-key)\s+[^\s,;]+/gi, (_match, label: string) => `${label} [redacted]`)
      .replace(/\bAIza[\w-]+\b/g, "[redacted]")
      .replace(/\s+/g, " ")
      .trim();
    return sanitized ? sanitized.slice(0, MAX_ERROR_DETAIL_LENGTH) : undefined;
  } catch { return undefined; }
}

export function providerHttpErrorMessage(provider: string, status: number, detail?: string): string {
  return `${provider} returned HTTP ${status}.${detail ? ` ${detail}` : ""}`;
}

export function providerErrorKind(status: number): "quota_exceeded" | "rate_limit" | "transient" | "request" {
  return status === 402 ? "quota_exceeded" : status === 429 ? "rate_limit" : status >= 500 ? "transient" : "request";
}

export function extractRemainingQuotaPercent(headers?: Pick<Headers, "get">): number | undefined {
  if (!headers) return undefined;
  const pairs: Array<[string, string]> = [
    ["x-ratelimit-remaining-requests", "x-ratelimit-limit-requests"],
    ["x-ratelimit-remaining-tokens", "x-ratelimit-limit-tokens"],
    ["x-ratelimit-remaining", "x-ratelimit-limit"]
  ];
  let lowest: number | undefined;
  for (const [remKey, limKey] of pairs) {
    const rem = Number(headers.get(remKey));
    const lim = Number(headers.get(limKey));
    if (Number.isFinite(rem) && Number.isFinite(lim) && lim > 0) {
      const pct = Math.max(0, Math.min(100, (rem / lim) * 100));
      lowest = lowest === undefined ? pct : Math.min(lowest, pct);
    }
  }
  return lowest;
}