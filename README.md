# opencode-auto-router
Open-source OpenCode plugin for automatic routing across your connected models.

## Try the prototype (OpenCode 2.4.5)

Run `npm install` in this checkout. To enable the plugin for both Windows
Desktop and the CLI, add the checkout directory to the existing `plugins`
array in your global OpenCode config (`~/.config/opencode/opencode.jsonc`).
For a single project, use its `opencode.json` instead. Example entry:

```json
{
  "plugins": [{ "package": "C:/Git/opencode-auto-router" }]
}
```

`opencode plugin list` should show `jai-auto`; `opencode models` should list
`<provider>/jai-auto`. In Desktop, open the model picker, search for
**JAI Auto**, select it under a provider, then send a prompt normally. The plugin
uses local rules, not a classifier service. It can select another provider's
Auto entry and dispatch to a real model without opening another session.
Selecting a real model manually disables routing.

The prototype routes at prompt admission. During the turn, the executing model
can call `jai_handoff` with the next stage and its findings. Local rules choose
the next model, which receives the same session history, including tool results.
If the executing model never signals a stage change, it keeps the task.
Queued prompts inherit the active selection at delivery.

When a prompt is routed, a `[JAI Auto] routing to <provider>/<model> (<reason>)`
note appears in the chat before the answer. The note is saved in the session
history, so later models see it too. Set `"announce": false` to turn it off.

If the chosen model fails (quota exhausted, rate limit, provider error), JAI Auto
retries the same request on the next compatible model without a new Enter, and
skips the failed model for `cooldownMinutes` (default 10). The fallback is not
announced in the chat: a note posted mid-turn would start an extra turn. The
retry line and the answering model's name show the switch. Retries are capped
by OpenCode's built-in attempt limit.

### Choosing which models Auto may use

In OpenCode Desktop, type `/jai` in the prompt (or run **JAI Auto: choose models**
from the command palette). A dialog lists every connected model, grouped by
provider. Each provider is a collapsible group (click its name) with a
count of enabled models and a toggle that switches the whole provider; each model
has its own toggle. Typing in the filter box expands every match. While **JAI Auto** is the selected model, a pill above the prompt shows
`Auto · <on>/<total> models`; clicking it opens the same list. The list is also a
page under **Settings → JAI Auto**. Toggles apply immediately, are stored by the
plugin, survive restarts, and only affect Auto: the manual model picker keeps
every model. After installing or updating the plugin, restart OpenCode Desktop
once so it loads the plugin's GUI. Building the GUI from source needs `npm run build`,
which writes `gui-experimental.cjs` at the package root (the path OpenCode reads
for plugins installed from a local directory).

The terminal (CLI/TUI) has no toggle list yet; use the options below there.

### Provider usage

In Desktop, the session title row (beside the context ring) lists every connected
provider with its fullest window, for example `Claude ▬ 89%  Groq ▬ 3%  OpenAI —  OpenCode —`;
a dash means the provider has reported no numbers. Each provider in the panel has a
**Show at top** toggle: turned off, it stays in the panel but leaves the header badge. Clicking it, or typing
`/jai-usage`, opens every provider's windows with their reset times and the last
quota error. JAI Auto skips a provider while one of its windows is at 98% or more.

| Provider | Source | Windows |
|---|---|---|
| Claude (`claude-agent`) | Anthropic's plan usage, read with the Claude Code login in `~/.claude/.credentials.json`, every 5 minutes | 5 h, week |
| Groq and other OpenAI-compatible API keys | `x-ratelimit-*` headers of each response | requests, tokens |
| OpenAI through a ChatGPT login | Plan percentage read with a Muse login (`~/.codex/auth.json`, ChatGPT usage endpoint every 5 minutes; an expired Codex token is refreshed and written back to that file). Without a Codex login, local OpenCode token counts (rolling 5 h / week) are shown instead | 5 h, week (plan) or local tokens |
| OpenCode Zen | No percentage reported per response. Local OpenCode token counts (rolling 5 h / week) are shown instead | local tokens |

Only numbers are stored, in the plugin's storage: no credentials, headers with
credentials, response bodies or prompts. The Claude token is read for each poll and
never stored. Set `"claudeUsage": false` in the plugin options to turn the poll off.
Local token counts are counted from recent OpenCode session messages and are **not**
the provider's plan percentage; set `"localUsage": false` to turn that counting off.
Set `"chatgptUsage": false` to turn the ChatGPT/Codex poll off.

Plugin options take `provider/model` patterns with `*` wildcards (case-insensitive).
`models` lists the only models Auto may use (default: all connected models);
`exclude` removes models from that set. Neither option hides anything from the
manual model picker.

```json
{
  "plugins": [{
    "package": "C:/Git/opencode-auto-router",
    "options": {
      "models": ["openai/*", "opencode/*", "groq/*"],
      "exclude": ["openai/gpt-*-nano"],
      "profiles": { "openai/gpt-5.5": "deep" },
      "cooldownMinutes": 10,
      "announce": true,
      "claudeUsage": true,
      "chatgptUsage": true,
      "localUsage": true
    }
  }]
}
```

Planning requests (e.g. `Crie um plano de migração`) and repository or code investigations
(e.g. `Analyze the codebase`) prefer the `deep` tier, then `balanced`, then `fast`.
A file lookup such as `Onde fica o código?` still prefers `fast`.
`profiles` overrides the tier guessed from a model's name (`fast`, `balanced`, `deep`).
Mark your preferred reasoning models as `deep`; this chooses a model, not a provider-specific reasoning effort setting.

Context filtering estimates the new text only, not the entire session.
Model names supply heuristic performance tiers, not benchmarks.

Run `npm test` for routing and hook tests. With OpenCode 2.4.5 installed,
run `npm run test:integration` for a same-turn handoff between two local HTTP
providers, a quota fallback and the `exclude` option. Run
`node integration/handoff.mjs --queue` to also test queued input.
