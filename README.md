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

Context filtering estimates the new text only, not the entire session.
Model names supply heuristic performance tiers, not benchmarks.

Run `npm test` for routing and hook tests. With OpenCode 2.4.5 installed,
run `npm run test:integration` for a same-turn handoff between two local HTTP
providers, or `node integration/handoff.mjs --queue` to also test queued input.
