import { Plugin } from "@opencode/plugin";
import { chooseModel } from "./router.mjs";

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

function eligible(model) {
  return model.enabled && model.id !== alias && model.status !== "deprecated" &&
    (model.type ?? "chat") === "chat" && model.capabilities.output.some(type => type.startsWith("text"));
}

export default Plugin.define({
  id: "jai-auto",
  async setup(ctx) {
    const owners = new Set();
    await ctx.model.transform(editor => {
      owners.clear();
      for (const model of editor.list().filter(eligible)) {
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

    await ctx.session.hook("prompt", async ({ sessionID, prompt }) => {
      const session = await ctx.session.get({ sessionID });
      const selected = session.model;
      if (selected?.id !== alias || !owners.has(selected.providerID)) return;
      const { data } = await ctx.model.list();
      const { model } = chooseModel({
        text: prompt.text,
        candidates: data.filter(m => owners.has(m.providerID) && eligible(m)).map(m => candidate(m, ctx.options.profiles)),
        previous: { providerID: selected.providerID, id: selected.variant },
        needsTools: true,
        needsImage: prompt.files?.some(f => f.mime?.startsWith("image/") || /^data:image\//i.test(f.uri ?? "")),
        contextTokens: Math.ceil((prompt.text ?? "").length / 4),
      });
      if (!model) throw new Error("JAI Auto: no compatible connected model.");
      // Core restricts resolve to one provider. Select its alias before dispatch;
      // the session's variant carries the target across continuations and reloads.
      await ctx.session.switchModel({ sessionID, model: { providerID: model.providerID, id: alias, variant: model.id } });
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
  },
});
