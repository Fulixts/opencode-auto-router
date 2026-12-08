// Loads the built Desktop bundle with the host modules stubbed and runs its setup.
import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import test from "node:test";

test("Desktop bundle registers /jai, the composer pill and the settings page", async () => {
  const require = createRequire(import.meta.url);
  const solid = require("solid-js");
  const registries = { Command: "Command", ComposerPill: "ComposerPill", SettingsPage: "SettingsPage", Slot: "Slot" };
  const stubs = {
    "solid-js": solid,
    "solid-js/web": new Proxy({}, { get: () => () => null }),
    "@opencode/plugin/gui": { ...registries, Plugin: { define: d => d } },
    "@opencode/plugin/rpc": { Rpc: { define: d => d } },
  };
  const load = Module._load;
  Module._load = (request, ...rest) => stubs[request] ?? load(request, ...rest);
  let definition;
  try {
    definition = require("./gui-experimental.cjs").default;
  } finally {
    Module._load = load;
  }
  const models = [{ key: "a/x", providerID: "a", name: "X", enabled: true, profile: "fast" }, { key: "b/y", providerID: "b", name: "Y", enabled: false, profile: "deep" }];
  const added = {};
  const toggled = [];
  const cleanup = definition.setup({
    ui: {},
    t: (key, params) => (params ? `${key}:${params.on}/${params.total}` : key),
    add: (registry, item) => { (added[registry] ??= []).push(typeof item === "function" ? item() : item); },
    dialogs: { open: () => {} },
    client: { rpc: () => ({
      models: async () => ({ models }),
      toggle: async input => { toggled.push(input); return {}; },
      usage: async () => ({ providers: [] }),
      events: { on: () => () => {} },
    }) },
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(added.Command.map(c => c.slash.name), ["jai", "jai-usage"]);
  assert.equal(added.Slot[0].at, "session.header");
  assert.equal(typeof cleanup, "function");
  const pill = model => added.ComposerPill[0].show({ screen: { composer: { model: () => model } } });
  assert.equal(pill({ providerID: "a", modelID: "x" }), undefined);
  assert.equal(pill({ providerID: "a", modelID: "jai-auto" }).label, "pill:1/2");
  assert.equal(added.SettingsPage[0].id, "jai-auto");
  cleanup();
});
