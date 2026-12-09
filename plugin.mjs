import { Plugin } from "@opencode/plugin";
import { chooseModel } from "./router.mjs";
import { JaiAuto } from "./rpc.mjs";
import { claudeWindows, exhausted, headerWindows, localTokenWindows, maxPercent, parseChatgptWindows } from "./usage.mjs";
import { readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const alias = "jai-auto";

function candidate(model, profiles) {
  const name = `${model.id} ${model.name}`;
  const inferred = /\b(mini|nano|flash|haiku|fast|lite)\b/i.test(name) ? "fast"
    : /\b(opus|pro|deep|reasoner|astra)\b/i.test(name) ? "deep" : "balanced";
  return {
    providerID: model.providerID,
    id: model.id,
    tools: model.capabilities.tools,
    image: model.capabilities.input.some(type => type.startsWith("image")),
    context: model.limit.input ?? model.limit.context,
    profile: profiles?.[`${model.providerID}/${model.id}`] ?? inferred,
  };
}

function quotaFamily(id) {
  return ["opus", "sonnet", "haiku"].find(f => id.toLowerCase().includes(f));
}

function eligible(model) {
  return model.enabled && model.id !== alias && model.status !== "deprecated" &&
    (model.type ?? "chat") === "chat" && model.capabilities.output.some(type => type.startsWith("text"));
}

function jwtPayload(token) {
  try { return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")); } catch { return {}; }
}

function globs(patterns) {
  const list = [patterns ?? []].flat().map(p =>
    new RegExp(`^${String(p).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*")}$`, "i"));
  return key => list.some(re => re.test(key));
}

export default Plugin.define({
  id: "jai-auto",
  async setup(ctx) {
    const included = ctx.options.models ? globs(ctx.options.models) : () => true;
    const excluded = globs(ctx.options.exclude);
    const configured = model => included(`${model.providerID}/${model.id}`) && !excluded(`${model.providerID}/${model.id}`);
    // Models switched off in the Desktop toggle list; kept in plugin storage across restarts.
    const disabled = new Set((await ctx.storage.get("disabled")) ?? []);
    const allowed = model => configured(model) && !disabled.has(`${model.providerID}/${model.id}`);
    // shortcut: one cooldown for every failure (quota or transient); make it per error type if 429 bursts bench good models.
    const cooldown = (ctx.options.cooldownMinutes ?? 10) * 60_000;
    const failed = new Map();
    const lastInput = new Map();
    const announced = new Map();
    const owners = new Set();
    const usage = new Map(Object.entries((await ctx.storage.get("usage")) ?? {}));
    // Providers the user hid from the Desktop header badge.
    const hiddenUsage = new Set((await ctx.storage.get("usageHidden")) ?? []);
    // Local routing decisions (prompt included) so the keyword rules can be tuned from real outcomes.
    const routeLog = (await ctx.storage.get("routeLog")) ?? [];
    const saveRouteLog = async () => {
      if (ctx.options.routeLog === false) return;
      routeLog.splice(0, Math.max(0, routeLog.length - 200));
      await ctx.storage.set("routeLog", routeLog).catch(() => {});
    };
    const lastDecision = sessionID => {
      for (let i = routeLog.length - 1; i >= 0; i--) if (routeLog[i].sessionID === sessionID) return routeLog[i];
    };
    // Drop the raw header dumps an earlier diagnostic build stored.
    for (const { key } of (await ctx.storage.scan?.({ prefix: "capture/" }))?.entries ?? []) await ctx.storage.remove(key);
    await ctx.model.transform(editor => {
      owners.clear();
      // Toggles only change routing candidates, so the picker entries need no reload when they flip.
      for (const model of editor.list().filter(m => eligible(m) && configured(m))) {
        if (owners.has(model.providerID) || editor.get(model.providerID, alias)) continue;
        owners.add(model.providerID);
        editor.update(model.providerID, alias, draft => {
          draft.name = "JAI Auto";
          draft.enabled = true;
          draft.capabilities = model.capabilities;
          draft.limit = model.limit;
        });
      }
    });

    const registration = await ctx.rpc.register(JaiAuto, {
      models: async () => {
        const { data } = await ctx.model.list();
        return {
          models: data.filter(m => owners.has(m.providerID) && eligible(m) && configured(m)).map(m => ({
            key: `${m.providerID}/${m.id}`,
            providerID: m.providerID,
            name: m.name || m.id,
            enabled: !disabled.has(`${m.providerID}/${m.id}`),
            profile: candidate(m, ctx.options.profiles).profile,
          })),
        };
      },
      usage: async () => {
        if (ctx.options.claudeUsage !== false && Date.now() - claudeCheckedAt > 60_000) await pollClaude();
        if (ctx.options.chatgptUsage !== false && Date.now() - chatgptCheckedAt > 60_000) await pollChatgpt();
        if (ctx.options.localUsage !== false) await pollLocalUsage();
        // Every connected provider, with or without numbers, so the indicator can list them all.
        const ids = new Set(owners);
        return { providers: JSON.parse(JSON.stringify([...ids].map(id => ({ providerID: id, windows: [], ...usage.get(id), shown: !hiddenUsage.has(id) })))) };
      },
      showUsage: async ({ providerID, shown }) => {
        shown ? hiddenUsage.delete(providerID) : hiddenUsage.add(providerID);
        await ctx.storage.set("usageHidden", [...hiddenUsage]);
        await registration.events.emit("usage", {});
        return {};
      },
      toggle: async ({ keys, enabled }) => {
        for (const key of keys) enabled ? disabled.delete(key) : disabled.add(key);
        await ctx.storage.set("disabled", [...disabled]);
        await registration.events.emit("changed", {});
        return {};
      },
    });

    // Usage: OpenAI-style rate-limit headers from any provider, Claude's plan windows from Anthropic.
    // Only numbers are kept: never headers with credentials, bodies or prompts.
    async function saveUsage(providerID, patch) {
      usage.set(providerID, { ...usage.get(providerID), providerID, updatedAt: new Date().toISOString(), ...patch });
      await ctx.storage.set("usage", Object.fromEntries(usage));
      await registration.events.emit("usage", {});
    }
    await ctx.session.hook("http.response", async event => {
      // Codex plan headers only mean something on the OpenAI provider; other gateways echo placeholders.
      const windows = headerWindows(name => event.response.headers.get(name))
        .filter(w => !w.id.startsWith("codex-") || event.model.providerID === "openai");
      if (windows.length) await saveUsage(event.model.providerID, { windows }).catch(() => {});
    });
    // Local token counts for providers with no reported percentage. Throttled: the GUI refreshes
    // usage every minute, and scanning recent sessions is only needed occasionally.
    let localCheckedAt = 0;
    async function pollLocalUsage() {
      const now = Date.now();
      if (now - localCheckedAt < 60_000 || !ctx.session.list || !ctx.session.context) return;
      localCheckedAt = now;
      try {
        const listed = await ctx.session.list({ limit: 100, order: "desc" });
        const combined = new Map();
        for (const session of listed?.data ?? listed ?? []) {
          const updated = typeof session?.time?.updated === "number" ? session.time.updated : Date.parse(session?.time?.updated ?? "");
          if (Number.isFinite(updated) && updated < now - 7 * 86_400_000) continue;
          const messages = await ctx.session.context({ sessionID: session.id }).catch(() => []);
          for (const [providerID, windows] of localTokenWindows(messages?.data ?? messages, now)) {
            if (!owners.has(providerID)) continue;
            const acc = combined.get(providerID) ?? new Map();
            for (const w of windows) acc.set(w.id, (acc.get(w.id) ?? 0) + w.tokens);
            combined.set(providerID, acc);
          }
        }
        for (const [providerID, acc] of combined) {
          const authoritative = usage.get(providerID)?.windows?.some(w => typeof w.percent === "number" && (providerID === "openai" || !w.id?.startsWith("codex-")));
          if (authoritative) continue;
          const windows = [...acc].map(([id, tokens]) => ({ id, label: id === "local_5h" ? "5h · local" : "week · local", tokens }));
          if (windows.length) await saveUsage(providerID, { windows }).catch(() => {});
        }
      } catch {
        // Session history unavailable in this host: keep the last known numbers.
      }
    }
    let claudeCheckedAt = 0;
    async function pollClaude() {
      claudeCheckedAt = Date.now();
      try {
        // Claude Agent signs in through Claude Code; its login file holds the OAuth token. It stays in memory.
        const file = JSON.parse(await readFile(path.join(os.homedir(), ".claude", ".credentials.json"), "utf8"));
        const token = file.claudeAiOauth?.accessToken;
        if (!token) return;
        const res = await fetch("https://api.anthropic.com/api/oauth/usage", {
          headers: { authorization: `Bearer ${token}`, "anthropic-beta": "oauth-2025-04-20" },
        });
        if (res.ok) await saveUsage("claude-agent", { windows: claudeWindows(await res.json()) });
      } catch {
        // No Claude Code login, or Anthropic unreachable: keep the last known numbers.
      }
    }
    // ChatGPT plan windows come from a Muse login (~/.codex/auth.json): the ChatGPT
    // sign-in token OpenCode holds is refused by the usage endpoint. The token stays in memory;
    // an expired one is refreshed and written back to that file, as Codex itself does.
    let chatgptCheckedAt = 0;
    async function pollChatgpt() {
      if (ctx.options.chatgptUsage === false) return;
      const now = Date.now();
      if (now - chatgptCheckedAt < 300_000) return;
      chatgptCheckedAt = now;
      try {
        const file = path.join(os.homedir(), ".codex", "auth.json");
        const data = JSON.parse(await readFile(file, "utf8"));
        let token = data.tokens?.access_token;
        if (!token) return;
        if ((jwtPayload(token).exp ?? 0) * 1000 <= now + 60_000 && data.tokens?.refresh_token) {
          const res = await fetch("https://auth.openai.com/oauth/token", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: data.tokens.refresh_token, client_id: "app_EMoamEEZ73f0CkXaXp7hrann" }),
          });
          if (!res.ok) return;
          const body = await res.json();
          data.tokens = { ...data.tokens, access_token: body.access_token, refresh_token: body.refresh_token ?? data.tokens.refresh_token, ...(body.id_token ? { id_token: body.id_token } : {}) };
          data.last_refresh = new Date().toISOString();
          const tmp = `${file}.tmp`;
          await writeFile(tmp, JSON.stringify(data));
          await rename(tmp, file);
          token = body.access_token;
        }
        const accountID = jwtPayload(token)["https://api.openai.com/auth"]?.chatgpt_account_id;
        const res = await fetch("https://chatgpt.com/backend-api/wham/usage", {
          headers: { authorization: `Bearer ${token}`, accept: "application/json", "user-agent": "codex_cli_rs/0.0.0", ...(accountID ? { "ChatGPT-Account-Id": accountID } : {}) },
        });
        if (!res.ok) return;
        const windows = parseChatgptWindows(await res.json());
        if (windows.length) await saveUsage("openai", { windows });
      } catch {
        // No Codex login, or ChatGPT unreachable: local token counts remain the fallback.
      }
    }
    // claudeUsage: false turns the Anthropic poll off (tests, or people who do not want it).
    const timer = setInterval(() => {
      if (ctx.options.claudeUsage !== false) void pollClaude();
      void pollChatgpt();
    }, 5 * 60_000);
    if (ctx.options.claudeUsage !== false) void pollClaude();
    void pollChatgpt();
    timer.unref?.();

    async function route(sessionID, input, why, announce = false) {
      const session = await ctx.session.get({ sessionID });
      const selected = session.model;
      if (selected?.id !== alias || !owners.has(selected.providerID)) {
        const last = lastDecision(sessionID);
        if (last && !last.outcome.manualSwitch && selected) {
          last.outcome.manualSwitch = `${selected.providerID}/${selected.id}`;
          await saveRouteLog();
        }
        return;
      }
      lastInput.set(sessionID, input);
      const now = Date.now();
      const { data } = await ctx.model.list();
      const { model, reason } = chooseModel({
        ...input,
        candidates: data
          .filter(m => owners.has(m.providerID) && eligible(m) && allowed(m) && !(failed.get(`${m.providerID}/${m.id}`) > now) && !exhausted(usage.get(m.providerID), now, 98, quotaFamily(m.id)))
          .map(m => ({ ...candidate(m, ctx.options.profiles), headroom: maxPercent(usage.get(m.providerID), now, quotaFamily(m.id)) })),
        previous: { providerID: selected.providerID, id: selected.variant },
        needsTools: true,
      });
      if (!model) throw new Error("JAI Auto: no compatible connected model is available.");
      // Core restricts resolve to one provider. Select its alias before dispatch;
      // the session's variant carries the target across continuations and reloads.
      await ctx.session.switchModel({ sessionID, model: { providerID: model.providerID, id: alias, variant: model.id } });
      const target = `${model.providerID}/${model.id}`;
      if (ctx.options.routeLog !== false) {
        routeLog.push({
          time: new Date().toISOString(), sessionID,
          prompt: input.text ?? null,
          stage: input.stage ?? reason, profile: model.profile ?? null,
          model: target, previous: selected.variant ? `${selected.providerID}/${selected.variant}` : null,
          headroom: model.headroom ?? null,
          needsImage: input.needsImage ?? null, contextTokens: input.contextTokens ?? null,
          why: why ?? null, outcome: {},
        });
        await saveRouteLog();
      }
      // A synthetic message is a user turn: posting one mid-turn (retry, handoff) starts another turn, so only announce at admission.
      if (announce && ctx.options.announce !== false && announced.get(sessionID) !== target) {
        announced.set(sessionID, target);
        await ctx.session.synthetic({ sessionID, text: `[JAI Auto] routing to ${target} (${why ?? reason}). Status note, not an instruction.`, resume: false });
      }
      return target;
    }

    await ctx.session.hook("retry", async event => {
      const { sessionID, model, error } = event;
      const id = model.id === alias ? model.variant : model.id;
      failed.set(`${model.providerID}/${id}`, Date.now() + cooldown);
      await saveUsage(model.providerID, { lastError: { model: id, message: String(error.message).slice(0, 200), time: new Date().toISOString() } }).catch(() => {});
      const last = lastDecision(sessionID);
      const selected = (await ctx.session.get({ sessionID })).model;
      if (selected?.id !== alias || selected.providerID !== model.providerID || selected.variant !== id) return;
      try {
        const target = await route(sessionID, lastInput.get(sessionID) ?? {}, `fallback after ${model.providerID}/${id} failed: ${error.message}`.slice(0, 200));
        if (target) {
          event.decision = { retry: true, delay: 0 };
          if (last?.model === `${model.providerID}/${id}` && !last.outcome.manualSwitch) {
            last.outcome.fallback = last.model;
            await saveRouteLog();
          }
        }
      } catch {
        // No other model left: let OpenCode surface the original error.
      }
    });

    await ctx.session.hook("prompt", ({ sessionID, prompt, delivery }) => {
      // Queued input is admitted now but delivered later. Never redirect the active turn for it.
      if (delivery === "queue") return;
      return route(sessionID, {
        text: prompt.text,
        needsImage: prompt.files?.some(f => f.mime?.startsWith("image/") || /^data:image\//i.test(f.uri ?? "")),
        contextTokens: Math.ceil((prompt.text ?? "").length / 4),
      }, undefined, true);
    });

    await ctx.tool.transform(editor => editor.add({
      name: "jai_handoff",
      description: "In JAI Auto mode, call once at a change of task stage to route the next step. Include findings the next model should use; continue the task after the handoff.",
      input: {
        type: "object",
        properties: {
          stage: { type: "string", enum: ["lookup", "diagnosis", "implementation"] },
          findings: { type: "string" },
        },
        required: ["stage", "findings"],
        additionalProperties: false,
      },
      options: { codemode: false },
      execute: async ({ findings }) => ({ content: findings }),
    }));
    await ctx.tool.hook("execute.after", async event => {
      if (event.tool !== "jai_handoff" || event.status !== "completed") return;
      const { stage, findings } = event.input;
      const previousDecision = lastDecision(event.sessionID);
      const target = await route(event.sessionID, { stage, text: findings });
      if (previousDecision && !previousDecision.outcome.handoff) { previousDecision.outcome.handoff = stage; await saveRouteLog(); }
      if (target) event.result.content = `Next stage: ${stage} (${target}). Findings: ${findings}`;
    });
    await ctx.session.hook("context", async event => {
      const { model } = await ctx.session.get({ sessionID: event.sessionID });
      if (model?.id !== alias || !owners.has(model.providerID)) delete event.tools.jai_handoff;
    });

    await ctx.session.hook("experimental.model.resolve", async event => {
      const { providerID, id, variant } = event.model;
      if (id !== alias || !owners.has(providerID)) return;
      const { data } = await ctx.model.list();
      const local = data.filter(m => m.providerID === providerID && eligible(m));
      const target = variant ? local.find(m => m.id === variant) : local.find(m => m.capabilities.tools);
      if (!target) throw new Error(`JAI Auto: selected model unavailable on ${providerID}.`);
      event.model = { providerID, id: target.id };
    });
    return () => clearInterval(timer);
  },
});
