# opencode-auto-router
Open-source OpenCode plugin for automatic routing across your connected models.

## Try the prototype (OpenCode 2.4.5)

Run `npm install` in this checkout. In the project's `opencode.json`, add the
plugin's absolute file URL to the `plugins` array, for example:

```json
{
  "plugins": ["file:///C:/Git/opencode-auto-router/plugin.mjs"]
}
```

Select **JAI Auto** under a provider, then send a prompt normally. The plugin
uses local rules, not a classifier service. It can select another provider's
Auto entry and dispatch to a real model without opening another session.
Selecting a real model manually disables routing.

The prototype routes once per incoming prompt. Tool calls and subsequent
steps of that prompt keep the chosen model. Context filtering currently
estimates only the new text; it cannot guarantee the existing conversation
will fit. Model names supply heuristic performance tiers, not benchmarks.
Queued prompts and handoff between providers inside one turn are not verified.

Run `npm test` for the routing and plugin hook tests.
