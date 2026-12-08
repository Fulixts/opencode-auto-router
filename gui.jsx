// OpenCode Desktop part: a /jai command, a composer pill and a Settings page, all showing
// the same toggle list of the models JAI Auto may route to. The server part stores the choice.
import { createMemo, createSignal, For, Show } from "solid-js";
import { Command, ComposerPill, Plugin, SettingsPage } from "@opencode/plugin/gui";
import { JaiAuto } from "./rpc.mjs";

const alias = "jai-auto";

export default Plugin.define({
  i18n: {
    en: {
      title: "JAI Auto",
      description: "Models JAI Auto may route to. Turning one off hides it from Auto only, not from the model picker.",
      command: "JAI Auto: choose models",
      filter: "Filter models",
      allOn: "All on",
      allOff: "All off",
      empty: "No connected models.",
      pill: "Auto · {{on}}/{{total}} models",
    },
    "pt-BR": {
      title: "JAI Auto",
      description: "Modelos que o JAI Auto pode usar. Desligar um modelo tira ele só do Auto, não do seletor de modelos.",
      command: "JAI Auto: escolher modelos",
      filter: "Filtrar modelos",
      allOn: "Ligar todos",
      allOff: "Desligar todos",
      empty: "Nenhum modelo conectado.",
      pill: "Auto · {{on}}/{{total}} modelos",
    },
  },
  setup(ctx) {
    const ui = ctx.ui;
    const rpc = () => ctx.client.rpc(JaiAuto);
    const [models, setModels] = createSignal([]);
    const refresh = () => rpc().models({}).then(r => setModels(r.models)).catch(() => {});
    const toggle = (keys, enabled) => {
      setModels(list => list.map(m => (keys.includes(m.key) ? { ...m, enabled } : m)));
      rpc().toggle({ keys, enabled }).catch(refresh);
    };
    refresh();
    const unsubscribe = rpc().events.on("changed", refresh);

    const List = () => {
      const [query, setQuery] = createSignal("");
      const groups = createMemo(() => {
        const q = query().trim().toLowerCase();
        const byProvider = new Map();
        for (const m of models()) {
          if (q && !`${m.key} ${m.name}`.toLowerCase().includes(q)) continue;
          byProvider.set(m.providerID, [...(byProvider.get(m.providerID) ?? []), m]);
        }
        return [...byProvider];
      });
      return (
        <div style={{ display: "flex", "flex-direction": "column", gap: "12px" }}>
          <ui.TextInput value={query()} onInput={setQuery} label={ctx.t("filter")} placeholder={ctx.t("filter")} type="search" autofocus />
          <Show when={models().length} fallback={<p>{ctx.t("empty")}</p>}>
            <div style={{ "max-height": "70vh", "min-height": "50vh", overflow: "auto" }}>
              <For each={groups()}>
                {([providerID, list]) => (
                  <ui.SettingsSection title={providerID}>
                    <div style={{ display: "flex", gap: "8px", "justify-content": "flex-end" }}>
                      <ui.Button size="small" variant="ghost" onClick={() => toggle(list.map(m => m.key), true)}>{ctx.t("allOn")}</ui.Button>
                      <ui.Button size="small" variant="ghost" onClick={() => toggle(list.map(m => m.key), false)}>{ctx.t("allOff")}</ui.Button>
                    </div>
                    <For each={list}>
                      {m => (
                        <ui.SettingsRow id={m.key} title={m.name} description={`${m.key} · ${m.profile}`}>
                          <ui.Switch label={m.key} hideLabel checked={m.enabled} onChange={on => toggle([m.key], on)} />
                        </ui.SettingsRow>
                      )}
                    </For>
                  </ui.SettingsSection>
                )}
              </For>
            </div>
          </Show>
        </div>
      );
    };

    const open = () => {
      refresh();
      ctx.dialogs.open(() => (
        <ui.Dialog title={ctx.t("title")} description={ctx.t("description")} size="large">
          <List />
        </ui.Dialog>
      ));
    };

    ctx.add(Command, () => ({
      id: "models",
      title: ctx.t("command"),
      keywords: "jai auto router models toggle",
      group: ctx.t("title"),
      section: "model",
      slash: { name: "jai" },
      run: open,
    }));

    ctx.add(ComposerPill, {
      id: "models",
      show: input => {
        if (input.screen?.composer?.model?.()?.modelID !== alias) return undefined;
        const list = models();
        const on = list.filter(m => m.enabled).length;
        return {
          label: ctx.t("pill", { on, total: list.length }),
          tone: on ? undefined : "danger",
          title: ctx.t("command"),
          run: open,
        };
      },
    });

    ctx.add(SettingsPage, {
      id: "jai-auto",
      get title() { return ctx.t("title"); },
      get entries() { return [{ id: "models", title: ctx.t("command"), keywords: "jai auto router models" }]; },
      render: () => (
        <ui.SettingsLayout title={ctx.t("title")} description={ctx.t("description")}>
          <List />
        </ui.SettingsLayout>
      ),
    });

    return unsubscribe;
  },
});
