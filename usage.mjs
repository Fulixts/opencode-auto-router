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

// x-codex-{primary,secondary}-used-percent (ChatGPT sign-in backend): plan windows as percentages.
function codexWindows(get, now) {
  const windows = [];
  for (const slot of ["primary", "secondary"]) {
    const used = Number(get(`x-codex-${slot}-used-percent`));
    if (!Number.isFinite(used)) continue;
    const minutes = Number(get(`x-codex-${slot}-window-minutes`));
    const label = minutes >= 7 * 1440 ? "week" : minutes > 0 && minutes <= 360 ? "5h" : slot === "primary" ? "5h" : "week";
    const reset = Number(get(`x-codex-${slot}-reset-after-seconds`));
    // Some gateways send 0%/reset-0 placeholders; a real window with 0% used still has a reset ahead.
    if (used === 0 && !(reset > 0)) continue;
    windows.push({
      id: `codex-${slot}`,
      label,
      percent: Math.round(Math.max(0, Math.min(100, used))),
      ...(Number.isFinite(reset) && reset >= 0 ? { resetsAt: new Date(now + reset * 1000).toISOString() } : {}),
    });
  }
  return windows;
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
  return [...codexWindows(get, now), ...windows];
}

// ChatGPT plan usage reply (backend-api/wham/usage, read with a Muse login).
export function parseChatgptWindows(body, now = Date.now()) {
  const windows = [];
  for (const slot of ["primary", "secondary"]) {
    const w = body?.rate_limit?.[`${slot}_window`];
    if (!w || typeof w.used_percent !== "number") continue;
    const seconds = Number(w.limit_window_seconds);
    const label = seconds >= 7 * 86_400 - 3_600 ? "week" : seconds > 0 && seconds <= 6 * 3_600 ? "5h" : slot === "primary" ? "5h" : "week";
    const resetsAt = Number.isFinite(w.reset_at) ? new Date(w.reset_at * 1000).toISOString()
      : Number.isFinite(w.reset_after_seconds) ? new Date(now + w.reset_after_seconds * 1000).toISOString() : undefined;
    windows.push({ id: `chatgpt-${slot}`, label, percent: Math.round(Math.max(0, Math.min(100, w.used_percent))), ...(resetsAt ? { resetsAt } : {}) });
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

// Highest share used across shared and this family's windows; family-specific windows of other
// families (e.g. Claude's seven_day_opus) do not count. Undefined when nothing is reported.
export function maxPercent(entry, now = Date.now(), family) {
  const families = ["opus", "sonnet", "haiku"];
  const percents = (entry?.windows ?? [])
    .filter(w => typeof w.percent === "number" && (!w.resetsAt || Date.parse(w.resetsAt) > now) && !families.some(f => f !== family && w.id?.endsWith(`_${f}`)))
    .map(w => w.percent);
  return percents.length ? Math.max(...percents) : undefined;
}

// A provider is spent when a reported percentage window is (nearly) full and has not reset yet.
export function exhausted(entry, now = Date.now(), threshold = 98, family) {
  return (maxPercent(entry, now, family) ?? -1) >= threshold;
}
