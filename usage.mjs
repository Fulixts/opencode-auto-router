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

export function tokenTotal(tokens) {
  if (!tokens) return 0;
  return [tokens.input, tokens.output, tokens.reasoning, tokens.cache?.read, tokens.cache?.write]
    .reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
}

// Providers that report no percentage (ChatGPT login, OpenCode Zen) still show how many tokens
// OpenCode used locally in rolling 5 h / week windows. These are counts, not plan percentages.
export function localTokenWindows(messages, now = Date.now()) {
  const spans = [["local_5h", "5h · local", 5 * 3_600_000], ["local_week", "week · local", 7 * 86_400_000]];
  const totals = new Map();
  for (const message of messages ?? []) {
    if (message?.type !== "assistant" || !message.model?.providerID || !message.tokens) continue;
    const created = typeof message.time?.created === "number" ? message.time.created : Date.parse(message.time?.created ?? "");
    const total = tokenTotal(message.tokens);
    if (!Number.isFinite(created) || !(total > 0)) continue;
    const sums = totals.get(message.model.providerID) ?? spans.map(() => 0);
    spans.forEach(([, , ms], index) => { if (created >= now - ms) sums[index] += total; });
    totals.set(message.model.providerID, sums);
  }
  return new Map([...totals]
    .map(([providerID, sums]) => [providerID, spans.map(([id, label], index) => ({ id, label, tokens: Math.round(sums[index]) })).filter(w => w.tokens > 0)])
    .filter(([, windows]) => windows.length));
}

// A provider is spent when a reported percentage window is (nearly) full and has not reset yet.
export function exhausted(entry, now = Date.now(), threshold = 98) {
  return (entry?.windows ?? []).some(w => typeof w.percent === "number" && w.percent >= threshold && (!w.resetsAt || Date.parse(w.resetsAt) > now));
}
