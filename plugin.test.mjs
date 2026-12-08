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
  let rpcImpl;
  const session = { model: { providerID: "left", id: "jai-auto" } };
  await plugin.setup({
    options: { claudeUsage: false },
    storage: { get: async key => stored[key], set: async (key, value) => { stored[key] = value; } },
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
      hook: (name, fn) => { hooks[name] = fn; },
      switchModel: async ({ model }) => { session.model = model; },
      synthetic: async ({ text }) => { notes.push(text); },
    },
  });
  await hooks.prompt({ sessionID: "s", prompt: { text: "Diagnose this regression" } });
  assert.equal(session.model.providerID, "right");
  assert.match(notes.at(-1), /routing to right\/opus/);
  const retry = { sessionID: "s", model: { providerID: "right", id: "opus" }, error: { message: "quota" }, decision: { retry: false } };
  await hooks.retry(retry);
  assert.deepEqual(retry.decision, { retry: true, delay: 0 });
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
  session.model = { providerID: "left", id: "jai-auto", variant: "mini" };
  await assert.rejects(hooks.prompt({ sessionID: "s", prompt: { text: "list files" } }), /no compatible/);
  session.model = { providerID: "left", id: "mini" };
  await hooks.prompt({ sessionID: "s", prompt: { text: "diagnose" } });
  assert.deepEqual(session.model, { providerID: "left", id: "mini" });
});
