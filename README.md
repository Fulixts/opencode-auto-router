# JAI Auto for OpenCode

An OpenCode plugin that routes a prompt to a compatible model among your connected providers. It uses local, deterministic rules rather than another AI call to choose a model. Routing works in OpenCode Desktop and the terminal; the interactive menus described below are Desktop-only.

## Install from this repository

Requires OpenCode V2 (developed against 2.4.5) and Node.js. Clone the repository, install dependencies, then add its **absolute directory path** to the `plugins` array of your global `~/.config/opencode/opencode.jsonc`:

```sh
npm install
```

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    { "package": "C:/path/to/opencode-auto-router" }
  ]
}
```

The Desktop reads the global config; for terminal-only use you can instead add the plugin to a project's `opencode.jsonc`. Merge the entry into an existing `plugins` array rather than replacing your other plugins. The prebuilt Desktop bundle is included in this checkout; if you edit `gui.jsx`, rebuild it with `npm run build`.

Check that `opencode plugin list` includes `jai-auto` and `opencode models` includes `<provider>/jai-auto`. Choose **JAI Auto** in the model picker and send a prompt normally. It appears under each connected provider; the entry you choose is only the starting point, not a restriction to that provider. Selecting a regular model again stops automatic routing for subsequent prompts. Use `/reload` if a config change has not loaded.

## What it does

1. At prompt admission, the plugin filters connected chat models by your allow/exclude settings, Desktop toggles, tool and image support, and estimated context needs. It classifies the task as lookup, implementation, or diagnosis from its wording and prefers a fast, balanced, or deep model respectively. Regression reports such as “parou de funcionar” or “stopped working”, and review, comparison or performance requests, count as diagnosis even without an explicit request to debug; explain/how-it-works questions count as lookup. Inside the preferred profile, the previous model is kept when it belongs to that profile; otherwise the provider with the most quota headroom wins, with unknown usage counting as half used. A simple continuation can keep the previous compatible model. The choice is announced in the chat as `[JAI Auto] routing to <provider>/<model> (...)` unless `announce` is disabled.
2. The model can call the **`jai_handoff` tool** when the task changes stage, passing the next stage and its findings. The plugin can then select another model in the same session, preserving the conversation and tool results without another Enter. This is a model tool call, **not** a slash command. If the model never calls it, no automatic mid-task stage change occurs.
3. When a model fails, the retry hook can choose another compatible model and retry the same request, subject to OpenCode's retry limit. The failed model is put on cooldown (10 minutes by default). A fallback is shown by OpenCode's retry/answer display rather than an extra chat announcement, which would create another turn.
4. Every routing decision is appended to a local log in plugin storage (last 200 records, never sent anywhere): the full prompt, inferred stage, chosen profile/model, quota headroom, and the outcome when known (fallback after an error, a later `jai_handoff`, or a manual model switch). Set `routeLog: false` to disable. Reviewing these records shows which wordings land on the wrong model so the keyword rules in `router.mjs` can be tuned.

The choice is a heuristic, not a quality benchmark. Context estimation counts the new prompt rather than the full session. A queued prompt uses the active selection when delivered.

## Desktop commands and controls

| Action | Result |
|---|---|
| Select **JAI Auto** in the model picker | Enables automatic routing for that session's prompts. |
| `/jai` | Opens the model selection dialog. Search, expand or collapse a provider, toggle one model, or toggle an entire provider. |
| Click the `Auto · on/total models` pill above the composer | Opens the same model dialog while JAI Auto is selected. The dialog is also in **Settings → JAI Auto**. |
| `/jai-usage` | Opens the usage panel for all connected providers. |
| Click the usage indicator in the conversation header, beside the context ring | Opens the same usage panel. Each provider has a **Show at top** toggle: hiding it from the header does **not** hide it from this panel. |

The `/jai` and `/jai-usage` slash commands are Desktop GUI actions, not prompts sent to a model. The terminal has no toggle dialog or usage badge; use the configuration options below to restrict models there. Changes in either Desktop dialog save immediately to plugin storage and survive a restart. Turning a model off in `/jai` removes it from **Auto's candidates only**; it remains available for manual selection. Newly connected models start enabled.

## Provider usage and limits

The header indicator lists the providers you chose to show, displaying the fullest known window for each. Click it for all reported windows, reset times and last errors. A dash means no usage number is available, **not** that the provider has 0% usage.

| Provider | Available data |
|---|---|
| Claude Agent with an existing Claude Code login | Plan usage for the 5-hour and weekly windows, polled from Anthropic about every five minutes using `~/.claude/.credentials.json`. |
| Groq and compatible API-key providers | Request/token rate-limit headers when those providers respond. These are **not** necessarily 5-hour or weekly plan limits. |
| OpenAI with a ChatGPT login | Plan usage for the 5-hour and weekly windows, polled from ChatGPT about every five minutes using a Muse login (`~/.codex/auth.json`); an expired Codex token is refreshed and written back to that file. Without a Codex login, local OpenCode token counts are shown instead. |
| OpenCode Zen | No per-response plan-limit percentage. Local OpenCode token counts (rolling 5 h / week) are shown instead. |

The plugin stores parsed usage numbers and the most recent error, not credentials, response bodies, prompts, or raw headers. The Claude token is used in memory for the poll. You can disable that poll with `claudeUsage: false`. Set `chatgptUsage: false` to turn the ChatGPT/Codex poll off. Local token counts are counted from recent OpenCode session messages and are **not** the provider's plan percentage; set `localUsage: false` to turn that counting off. JAI Auto avoids a provider whose reported window is at least 98% full until it resets; an unknown percentage is not treated as zero. Hiding a provider from the **header** only changes what is displayed, not routing eligibility.

## Configuration

Add options to the same plugin entry in `opencode.jsonc`:

```jsonc
{
  "plugins": [{
    "package": "C:/path/to/opencode-auto-router",
    "options": {
      "models": ["openai/*", "opencode/*", "groq/*"],
      "exclude": ["openai/gpt-*-nano"],
      "profiles": { "openai/gpt-5.5": "deep" },
      "cooldownMinutes": 10,
      "announce": true,
      "routeLog": true,
      "claudeUsage": true,
      "chatgptUsage": true,
      "localUsage": true
    }
  }]
}
```

All options are optional:

| Option | Effect |
|---|---|
| `models` | Allow only matching `provider/model` names. Omit it to allow all connected models. Supports case-insensitive `*` wildcards. |
| `exclude` | Remove matching models from Auto's candidates, including those allowed by `models`. Does not remove them from the manual picker. |
| `profiles` | Override a model's name-based tier with `fast`, `balanced`, or `deep`. |
| `cooldownMinutes` | How long to skip a model after a failed attempt; default `10`. Applies to transient errors too. |
| `announce` | Set to `false` to suppress the routing note at prompt admission; default is on. |
| `routeLog` | Set to `false` to stop appending local routing decision records (prompt included, last 200 kept); default is on. |
| `claudeUsage` | Set to `false` to disable polling Claude usage; default is on. |
| `chatgptUsage` | Set to `false` to disable polling ChatGPT usage with the Codex login; default is on. |
| `localUsage` | Set to `false` to disable counting local tokens for providers without a percentage; default is on. |

Planning requests (e.g. `Crie um plano de migração`) and repository or code investigations (e.g. `Analyze the codebase`) prefer the `deep` tier, then `balanced`, then `fast`. A file lookup such as `Onde fica o código?` still prefers `fast`. Mark your preferred reasoning models as `deep` in `profiles`; this chooses a model, not a provider-specific reasoning effort setting.

The Desktop model toggles further restrict the candidates allowed by `models` and `exclude`; they do not override these options. If no compatible enabled model remains, Auto reports an error rather than silently choosing a disabled model.

## Development and verification

```sh
npm test
npm run test:integration
```

The integration suite uses local mock providers to verify a same-turn handoff, a quota fallback and exclusions; it requires an installed OpenCode V2 CLI. To also probe queued prompts, run `node integration/handoff.mjs --queue`. Run `npm run build` after changing the Desktop GUI; its output is `gui-experimental.cjs` at the package root.

GitHub Actions runs `npm install`, `npm run build`, `npm test` and `npm run test:integration` (with the OpenCode 2.4.5 CLI) on pull requests; the build step also fails if the committed `gui-experimental.cjs` is stale. Every merge to `main` then runs the Auto release workflow (`.github/workflows/auto-release.yml`): after the same checks pass, it bumps the patch version in `package.json`, commits and tags `v<version>`, publishes to npm when the `NPM_TOKEN` repository secret is configured, and creates a GitHub release.
