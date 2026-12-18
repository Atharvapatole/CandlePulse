export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
}

const buckets = new Map<string, number[]>();

/**
 * Sliding-window in-memory rate limiter for sensitive API endpoints.
 */
export function checkRateLimit(
  key: string,
  limit = 20,
  windowMs = 60_000,
  nowMs = Date.now()
): RateLimitResult {
  const cutoff = nowMs - windowMs;
  const existing = (buckets.get(key) ?? []).filter((ts) => ts > cutoff);

  if (existing.length >= limit) {
    buckets.set(key, existing);
    const oldest = existing[0] ?? nowMs;
    return {
      allowed: false,
      remaining: 0,
      resetAt: oldest + windowMs,
    };
  }

  existing.push(nowMs);
  buckets.set(key, existing);
  return {
    allowed: true,
    remaining: Math.max(0, limit - existing.length),
    resetAt: nowMs + windowMs,
  };
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() || "unknown";
  }
  return request.headers.get("x-real-ip") || "unknown";
}
