// OpenCode Desktop part: a /jai command, a composer pill and a Settings page, all showing
// the same toggle list of the models JAI Auto may route to. The server part stores the choice.
import { createMemo, createSignal, For, Show } from "solid-js";
import { Command, ComposerPill, Plugin, SettingsPage, Slot } from "@opencode/plugin/gui";
import { JaiAuto } from "./rpc.mjs";

const alias = "jai-auto";

export default Plugin.define({
  i18n: {
    en: {
      title: "JAI Auto",
      description: "Models JAI Auto may route to. Turning one off hides it from Auto only, not from the model picker.",
      command: "JAI Auto: choose models",
      filter: "Filter models",
      allOn: "All models of this provider",
      count: "{{on}}/{{total}} on",
      empty: "No connected models.",
      pill: "Auto · {{on}}/{{total}} models",
      usageTitle: "Provider usage",
      usageDescription: "Plan windows and rate limits, as each provider last reported them. Providers without a percentage show local tokens counted from OpenCode sessions. JAI Auto skips a provider whose reported window is full until it resets.",
      usageCommand: "JAI Auto: provider usage",
      usageEmpty: "No usage reported yet. Numbers appear after a provider answers (Groq and other API-key providers) or once a Claude Code login is found.",
      usageNone: "No numbers yet: they appear after this provider's next answer.",
      "usageNone.openai": "The plan percentage comes from a Muse login (~/.codex/auth.json) when one is present. No local OpenCode tokens counted for OpenAI yet.",
      "usageNone.opencode": "OpenCode Zen reports no percentage. No local OpenCode tokens counted for OpenCode yet.",
      tokens: "tokens",
      resets: "resets in {{time}}",
      updated: "updated {{time}} ago",
      lastError: "Last error {{time}} ago: {{message}}",
      now: "now",
      showTop: "Show at top",
    },
    "pt-BR": {
      title: "JAI Auto",
      description: "Modelos que o JAI Auto pode usar. Desligar um modelo tira ele só do Auto, não do seletor de modelos.",
      command: "JAI Auto: escolher modelos",
      filter: "Filtrar modelos",
      allOn: "Todos os modelos deste provedor",
      count: "{{on}}/{{total}} ligados",
      empty: "Nenhum modelo conectado.",
      pill: "Auto · {{on}}/{{total}} modelos",
      usageTitle: "Uso dos provedores",
      usageDescription: "Janelas do plano e limites de requisição, como cada provedor informou por último. Provedores sem percentual mostram os tokens locais contados das sessões do OpenCode. O JAI Auto pula um provedor com a janela informada cheia até ela zerar.",
      usageCommand: "JAI Auto: uso dos provedores",
      usageEmpty: "Nenhum uso informado ainda. Os números aparecem depois que um provedor responde (Groq e outros com chave de API) ou quando o login do Claude Code é encontrado.",
      usageNone: "Ainda sem números: aparecem depois da próxima resposta deste provedor.",
      "usageNone.openai": "O percentual do plano vem do login do Muse (~/.codex/auth.json) quando ele existe. Nenhum token local do OpenCode contado para a OpenAI ainda.",
      "usageNone.opencode": "O OpenCode Zen não informa percentual. Nenhum token local do OpenCode contado para o OpenCode ainda.",
      tokens: "tokens",
      resets: "zera em {{time}}",
      updated: "atualizado há {{time}}",
      lastError: "Último erro há {{time}}: {{message}}",
      now: "agora",
      showTop: "Mostrar no topo",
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
      // Providers start collapsed; a filter shows every match expanded.
      const [open, setOpen] = createSignal(new Set());
      const expanded = providerID => query().trim() !== "" || open().has(providerID);
      const flip = providerID => setOpen(prev => {
        const next = new Set(prev);
        next.has(providerID) ? next.delete(providerID) : next.add(providerID);
        return next;
      });
      const line = "1px solid color-mix(in srgb, currentColor 14%, transparent)";
      const muted = { opacity: 0.6, "font-size": "12px" };
      return (
        <div style={{ display: "flex", "flex-direction": "column", gap: "16px", padding: "4px 8px" }}>
          <ui.TextInput value={query()} onInput={setQuery} label={ctx.t("filter")} placeholder={ctx.t("filter")} type="search" autofocus />
          <Show when={models().length} fallback={<p style={muted}>{ctx.t("empty")}</p>}>
            <div style={{ "max-height": "65vh", "min-height": "45vh", overflow: "auto", display: "flex", "flex-direction": "column", gap: "10px", "padding-right": "4px" }}>
              <For each={groups()}>
                {([providerID, list]) => {
                  const on = () => list.filter(m => m.enabled).length;
                  return (
                    // flex-shrink 0: in the scrolling column, a shrunk group clipped its last rows instead of scrolling.
                    <section style={{ border: line, "border-radius": "10px", overflow: "hidden", "flex-shrink": 0 }}>
                      <div style={{ display: "flex", "align-items": "center", gap: "12px", padding: "10px 14px" }}>
                        <button
                          type="button"
                          aria-expanded={expanded(providerID)}
                          onClick={() => flip(providerID)}
                          style={{ flex: 1, display: "flex", "align-items": "center", gap: "10px", background: "none", border: "none", padding: 0, color: "inherit", font: "inherit", cursor: "pointer", "text-align": "left" }}
                        >
                          <span style={{ display: "inline-block", width: "12px", transition: "transform 150ms ease", transform: expanded(providerID) ? "rotate(90deg)" : "none" }}>›</span>
                          <span style={{ "font-weight": 600 }}>{providerID}</span>
                          <span style={muted}>{ctx.t("count", { on: on(), total: list.length })}</span>
                        </button>
                        <ui.Switch label={ctx.t("allOn")} hideLabel checked={on() === list.length} onChange={value => toggle(list.map(m => m.key), value)} />
                      </div>
                      <Show when={expanded(providerID)}>
                        <For each={list}>
                          {m => (
                            <div style={{ display: "flex", "align-items": "center", gap: "16px", padding: "10px 14px 10px 36px", "border-top": line }}>
                              <div style={{ flex: 1, "min-width": 0, display: "flex", "flex-direction": "column", gap: "2px" }}>
                                <span style={{ overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" }}>{m.name}</span>
                                <span style={{ ...muted, overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" }}>{`${m.key} · ${m.profile}`}</span>
                              </div>
                              <ui.Switch label={m.key} hideLabel checked={m.enabled} onChange={value => toggle([m.key], value)} />
                            </div>
                          )}
                        </For>
                      </Show>
                    </section>
                  );
                }}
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

    // Usage indicator: a compact badge in the session title row (beside the context ring) that opens
    // a dialog with every provider's windows.
    const [usage, setUsage] = createSignal([]);
    const [now, setNow] = createSignal(Date.now());
    const refreshUsage = () => rpc().usage({}).then(r => setUsage(r.providers)).catch(() => {});
    const showUsage = (providerID, shown) => {
      setUsage(list => list.map(e => (e.providerID === providerID ? { ...e, shown } : e)));
      rpc().showUsage({ providerID, shown }).catch(refreshUsage);
    };
    refreshUsage();
    const unsubscribeUsage = rpc().events.on("usage", refreshUsage);
    const clock = setInterval(() => { setNow(Date.now()); refreshUsage(); }, 60_000);
    const names = { "claude-agent": "Claude", groq: "Groq", openai: "OpenAI", opencode: "OpenCode" };
    const label = providerID => names[providerID] ?? providerID;
    const tone = percent => (percent >= 90 ? "#e5484d" : percent >= 70 ? "#f5a524" : "#30a46c");
    const fmt = value => value >= 1_000_000 ? `${parseFloat((value / 1_000_000).toFixed(1))}M` : value >= 1_000 ? `${parseFloat((value / 1_000).toFixed(1))}k` : `${Math.round(value)}`;
    const span = iso => {
      const ms = Math.abs(Date.parse(iso) - now());
      if (!(ms >= 60_000)) return ctx.t("now");
      const m = Math.round(ms / 60_000);
      const d = Math.floor(m / 1440);
      const h = Math.floor((m % 1440) / 60);
      return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m}m`;
    };
    const live = windows => (windows ?? []).filter(w => !w.resetsAt || Date.parse(w.resetsAt) > now());

    const Bar = props => (
      <div style={{ height: "6px", "border-radius": "3px", background: "color-mix(in srgb, currentColor 14%, transparent)", overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${props.percent}%`, background: tone(props.percent), transition: "width 300ms ease" }} />
      </div>
    );

    const UsageList = () => (
      <div style={{ display: "flex", "flex-direction": "column", gap: "12px", padding: "4px 8px", "max-height": "65vh", overflow: "auto" }}>
        <Show when={usage().length} fallback={<p style={{ opacity: 0.7 }}>{ctx.t("usageEmpty")}</p>}>
          <For each={ranked()}>
            {entry => (
              <section style={{ "flex-shrink": 0, border: "1px solid color-mix(in srgb, currentColor 14%, transparent)", "border-radius": "10px", padding: "12px 14px", display: "flex", "flex-direction": "column", gap: "10px" }}>
                <div style={{ display: "flex", "align-items": "baseline", gap: "10px" }}>
                  <span style={{ "font-weight": 600 }}>{label(entry.providerID)}</span>
                  <Show when={entry.updatedAt}>
                    <span style={{ opacity: 0.6, "font-size": "12px" }}>{ctx.t("updated", { time: span(entry.updatedAt) })}</span>
                  </Show>
                  <span style={{ "margin-left": "auto", display: "flex", "align-items": "center", gap: "8px", "font-size": "12px", opacity: 0.8 }}>
                    {ctx.t("showTop")}
                    <ui.Switch label={ctx.t("showTop")} hideLabel checked={entry.shown !== false} onChange={value => showUsage(entry.providerID, value)} />
                  </span>
                </div>
                <For each={live(entry.windows)} fallback={<span style={{ opacity: 0.6, "font-size": "12px" }}>{ctx.t(["openai", "opencode"].includes(entry.providerID) ? `usageNone.${entry.providerID}` : "usageNone")}</span>}>
                  {w => (
                    <div style={{ display: "flex", "flex-direction": "column", gap: "4px" }}>
                      <div style={{ display: "flex", "justify-content": "space-between", "font-size": "13px" }}>
                        <span>{w.label}</span>
                        <span>
                          <Show when={typeof w.percent === "number"} fallback={<b>{fmt(w.tokens)} {ctx.t("tokens")}</b>}>
                            <b style={{ color: tone(w.percent) }}>{w.percent}%</b>
                          </Show>
                          <Show when={w.resetsAt}><span style={{ opacity: 0.6 }}> · {ctx.t("resets", { time: span(w.resetsAt) })}</span></Show>
                        </span>
                      </div>
                      <Show when={typeof w.percent === "number"}><Bar percent={w.percent} /></Show>
                    </div>
                  )}
                </For>
                <Show when={entry.lastError}>
                  <span style={{ "font-size": "12px", color: "#e5484d" }}>{ctx.t("lastError", { time: span(entry.lastError.time), message: entry.lastError.message })}</span>
                </Show>
              </section>
            )}
          </For>
        </Show>
      </div>
    );

    const openUsage = () => {
      refreshUsage();
      ctx.dialogs.open(() => (
        <ui.Dialog title={ctx.t("usageTitle")} description={ctx.t("usageDescription")} size="large">
          <UsageList />
        </ui.Dialog>
      ));
    };

    // Every provider with its fullest live window; providers with numbers first, fullest first.
    const peak = entry => Math.max(-1, ...live(entry.windows).filter(w => typeof w.percent === "number").map(w => w.percent));
    const localTokens = entry => Math.max(0, ...live(entry.windows).map(w => w.tokens ?? 0));
    const ranked = () => [...usage()].sort((x, y) => peak(y) - peak(x));

    const UsageBadge = () => (
      <button
        type="button"
        title={ctx.t("usageTitle")}
        onClick={openUsage}
        style={{ display: "flex", "align-items": "center", gap: "12px", padding: "2px 8px", "border-radius": "6px", border: "none", background: "none", color: "inherit", font: "inherit", "font-size": "12px", cursor: "pointer", opacity: 0.85 }}
      >
        <Show when={usage().some(e => e.shown !== false)} fallback={<span>{ctx.t("usageTitle")}</span>}>
          <For each={ranked().filter(e => e.shown !== false)}>
            {entry => (
              <span style={{ display: "flex", "align-items": "center", gap: "4px" }} title={live(entry.windows).map(w => typeof w.percent === "number" ? `${w.label} ${w.percent}%` : `${w.label} ${fmt(w.tokens)} ${ctx.t("tokens")}`).join(" · ")}>
                <span style={{ opacity: 0.7 }}>{label(entry.providerID)}</span>
                <Show when={peak(entry) >= 0} fallback={<Show when={localTokens(entry) > 0} fallback={<span style={{ opacity: 0.45 }}>—</span>}><span>{fmt(localTokens(entry))}</span></Show>}>
                  <span style={{ width: "22px" }}><Bar percent={peak(entry)} /></span>
                  <span style={{ color: tone(peak(entry)) }}>{peak(entry)}%</span>
                </Show>
              </span>
            )}
          </For>
        </Show>
      </button>
    );

    ctx.add(Slot, { at: "session.header", order: 10, render: () => <UsageBadge /> });
    ctx.add(Command, () => ({ id: "usage", title: ctx.t("usageCommand"), keywords: "jai usage limits quota", group: ctx.t("title"), section: "model", slash: { name: "jai-usage" }, run: openUsage }));

    return () => {
      unsubscribe();
      unsubscribeUsage();
      clearInterval(clock);
    };
  },
});
