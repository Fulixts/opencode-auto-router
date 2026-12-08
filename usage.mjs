// Turns what providers report about their limits into usage windows: { id, label, percent, resetsAt? }.
// percent is the share already used (0-100).

// Durations in OpenAI-style rate-limit headers: "1ms", "17.5s", "1m26.4s", "2h3m".
export function parseDuration(text) {
  const units = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  let total = 0;
  let matched = false;
  for (const [, value, unit] of String(text).matchAll(/([\d.]+)(ms|s|m|h|d)/g)) {
    total += Number(value) * units[unit];
    matched = true;
  }
  return matched ? total : undefined;
}

// x-ratelimit-{limit,remaining,reset}-{requests,tokens} (Groq, OpenAI API keys and other OpenAI-compatible APIs).
export function headerWindows(get, now = Date.now()) {
  const windows = [];
  for (const kind of ["requests", "tokens"]) {
    const limit = Number(get(`x-ratelimit-limit-${kind}`));
    const remaining = Number(get(`x-ratelimit-remaining-${kind}`));
    if (!(limit > 0) || !Number.isFinite(remaining)) continue;
    const reset = parseDuration(get(`x-ratelimit-reset-${kind}`));
    windows.push({
      id: kind,
      label: kind,
      percent: Math.round(Math.max(0, Math.min(100, (1 - remaining / limit) * 100))),
      ...(reset !== undefined ? { resetsAt: new Date(now + reset).toISOString() } : {}),
    });
  }
  return windows;
}

// Anthropic's subscription usage reply (/api/oauth/usage).
export function claudeWindows(body) {
  return [["five_hour", "5h"], ["seven_day", "week"], ["seven_day_opus", "week · Opus"], ["seven_day_sonnet", "week · Sonnet"]]
    .filter(([key]) => body?.[key] && typeof body[key].utilization === "number")
    .map(([key, label]) => ({
      id: key,
      label,
      percent: Math.round(body[key].utilization_precise ?? body[key].utilization),
      ...(body[key].resets_at ? { resetsAt: new Date(body[key].resets_at).toISOString() } : {}),
    }));
}

// A provider is spent when a window is (nearly) full and has not reset yet.
export function exhausted(entry, now = Date.now(), threshold = 98) {
  return (entry?.windows ?? []).some(w => w.percent >= threshold && (!w.resetsAt || Date.parse(w.resetsAt) > now));
}
