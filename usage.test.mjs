import assert from "node:assert/strict";
import test from "node:test";
import { claudeWindows, exhausted, headerWindows, parseDuration } from "./usage.mjs";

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
});
