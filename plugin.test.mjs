import assert from "node:assert/strict";
import test from "node:test";
import plugin from "./plugin.mjs";

test("Auto changes providers at admission and resolves a real model for each request", async () => {
  const models = ["left", "right"].map((providerID, i) => ({
    providerID, id: i ? "opus" : "mini", enabled: true,
    capabilities: { input: ["text"], output: ["text"], tools: true },
    limit: { context: 4096 },
  }));
  const hooks = {};
  const notes = [];
  const stored = {};
  let rejectLogWrites = true;
  let rpcImpl;
  const session = { model: { providerID: "left", id: "jai-auto" } };
  await plugin.setup({
    options: { claudeUsage: false, chatgptUsage: false },
    storage: { get: async key => stored[key], set: async (key, value) => {
      if (key === "routeLog" && rejectLogWrites) throw new Error("storage unavailable");
      stored[key] = structuredClone(value);
    } },
    rpc: { register: async (_, impl) => { rpcImpl = impl; return { events: { emit: async () => {} } }; } },
    tool: { transform: fn => fn({ add() {} }), hook: (name, fn) => { hooks[name] = fn; } },
    model: {
      list: async () => ({ data: models }),
      transform: fn => fn({
        list: () => models.slice(),
        get: (p, id) => models.find(m => m.providerID === p && m.id === id),
        update(providerID, id, edit) {
          const alias = { providerID, id };
          edit(alias);
          models.push(alias);
        },
      }),
    },
    session: {
      get: async () => session,
      list: async () => ({ data: [{ id: "s", time: { updated: Date.now() } }] }),
      context: async () => [
        { type: "assistant", model: { providerID: "left", id: "mini" }, tokens: { input: 1000, output: 500, reasoning: 100, cache: { read: 400, write: 0 } }, time: { created: Date.now() - 3_600_000 } },
        { type: "assistant", model: { providerID: "right", id: "opus" }, tokens: { input: 3000, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, time: { created: Date.now() - 6 * 86_400_000 } },
      ],
      hook: (name, fn) => { hooks[name] = fn; },
      switchModel: async ({ model }) => { session.model = model; },
      synthetic: async ({ text }) => { notes.push(text); },
    },
  });
  await hooks.prompt({ sessionID: "s", prompt: { text: "Diagnose this regression" } });
  assert.equal(session.model.providerID, "right");
  assert.match(notes.at(-1), /routing to right\/opus/);
  const handoff = { tool: "jai_handoff", status: "completed", sessionID: "s", input: { stage: "diagnosis", findings: "found the bug" }, result: { content: "" } };
  await hooks["execute.after"](handoff);
  assert.match(handoff.result.content, /Next stage: diagnosis \(right\/opus\)/);
  const retry = { sessionID: "s", model: { providerID: "right", id: "opus" }, error: { message: "quota" }, decision: { retry: false } };
  await hooks.retry(retry);
  assert.deepEqual(retry.decision, { retry: true, delay: 0 });
  assert.equal(stored.routeLog, undefined);
  rejectLogWrites = false;
  assert.deepEqual(session.model, { providerID: "left", id: "jai-auto", variant: "mini" });
  session.model = { providerID: "right", id: "jai-auto", variant: "opus" };
  for (const kind of ["primary", "compaction", "generate", "title"]) {
    const request = { model: session.model, kind };
    await hooks["experimental.model.resolve"](request);
    assert.deepEqual(request.model, { providerID: "right", id: "opus" });
  }
  await hooks.prompt({ sessionID: "s", prompt: { text: "list files" } });
  assert.equal(session.model.providerID, "left");
  const { models: listed } = await rpcImpl.models({});
  assert.deepEqual(listed.map(m => [m.key, m.enabled]), [["left/mini", true], ["right/opus", true]]);
  await rpcImpl.toggle({ keys: ["left/mini"], enabled: false });
  assert.deepEqual(stored.disabled, ["left/mini"]);
  const providers = (await rpcImpl.usage({})).providers;
  assert.deepEqual(providers.find(p => p.providerID === "left").windows.map(w => [w.id, w.tokens]), [["local_5h", 2000], ["local_week", 2000]]);
  assert.deepEqual(providers.find(p => p.providerID === "right").windows.map(w => [w.id, w.tokens]), [["local_week", 3000]]);
  session.model = { providerID: "left", id: "jai-auto", variant: "mini" };
  await assert.rejects(hooks.prompt({ sessionID: "s", prompt: { text: "list files" } }), /no compatible/);
  session.model = { providerID: "left", id: "mini" };
  await hooks.prompt({ sessionID: "s", prompt: { text: "diagnose" } });
  assert.deepEqual(session.model, { providerID: "left", id: "mini" });
  const manualRetry = { ...retry, model: session.model, decision: { retry: false } };
  await hooks.retry(manualRetry);
  assert.equal(manualRetry.decision.retry, false);
  assert.equal(stored.routeLog.at(-1).outcome.fallback, undefined);
  const log = stored.routeLog;
  assert.equal(log[0].prompt, "Diagnose this regression");
  assert.equal(log[0].stage, "diagnosis");
  assert.equal(log[0].profile, "deep");
  assert.equal(log[0].model, "right/opus");
  assert.equal(log[0].outcome.handoff, "diagnosis");
  assert.equal(log[1].outcome.fallback, "right/opus");
  assert.equal(log.at(-1).outcome.manualSwitch, "left/mini");
});
