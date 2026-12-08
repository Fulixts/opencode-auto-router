import assert from "node:assert/strict";
import test from "node:test";
import { claudeWindows, exhausted, headerWindows, localTokenWindows, parseDuration, tokenTotal } from "./usage.mjs";

test("parses rate-limit durations", () => {
  assert.equal(parseDuration("1ms"), 1);
  assert.equal(parseDuration("1m26.4s"), 86_400);
  assert.equal(parseDuration("2h3m"), 7_380_000);
  assert.equal(parseDuration(undefined), undefined);
});

test("reads OpenAI-style headers and Anthropic usage", () => {
  const headers = { "x-ratelimit-limit-requests": "1000", "x-ratelimit-remaining-requests": "750", "x-ratelimit-reset-requests": "1m",
    "x-ratelimit-limit-tokens": "8000", "x-ratelimit-remaining-tokens": "8000" };
  assert.deepEqual(headerWindows(name => headers[name], 0), [
    { id: "requests", label: "requests", percent: 25, resetsAt: new Date(60_000).toISOString() },
    { id: "tokens", label: "tokens", percent: 0 },
  ]);
  const claude = claudeWindows({ five_hour: { utilization: 5, utilization_precise: 4.2, resets_at: "2026-12-08T23:29:59Z" }, seven_day: { utilization: 99 }, seven_day_opus: null });
  assert.deepEqual(claude.map(w => [w.label, w.percent]), [["5h", 4], ["week", 99]]);
  assert.equal(exhausted({ windows: claude }), true);
  assert.equal(exhausted({ windows: [{ percent: 100, resetsAt: new Date(0).toISOString() }] }), false);
  assert.equal(exhausted({ windows: [{ tokens: 999_999 }] }), false);
});

test("counts local tokens in rolling 5h and week windows when a provider reports no percentage", () => {
  const now = 7 * 86_400_000;
  const message = (providerID, age, tokens) => ({ type: "assistant", model: { providerID }, tokens, time: { created: now - age } });
  const tokens = { input: 1000, output: 500, reasoning: 100, cache: { read: 400, write: 0 } };
  assert.equal(tokenTotal(tokens), 2000);
  const windows = localTokenWindows([
    message("openai", 3_600_000, tokens),
    message("openai", 6 * 86_400_000, { input: 3000, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }),
    message("groq", 8 * 86_400_000, tokens),
    { type: "user", model: { providerID: "openai" }, tokens, time: { created: now } },
  ], now);
  assert.deepEqual(windows.get("openai").map(w => [w.id, w.tokens]), [["local_5h", 2000], ["local_week", 5000]]);
  assert.equal(windows.has("groq"), false);
});
