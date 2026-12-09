# Lumen agents

Starter templates for building agents that work inside [Lumen](https://lumen.run) processes.

In Lumen, an agent is an OAuth application installed into an organization as an **app user**. People assign it a process step, Lumen opens an **agent session** and sends your agent a webhook, and the agent reports back with activities: thoughts, actions, questions, and a final response that completes the step with schema-valid field values.

Every example in this repository ships a **Lumen app manifest**, so creating the OAuth application takes one paste instead of filling in a form.

## Examples

| Example | Framework | What it shows |
| --- | --- | --- |
| [`examples/eve`](examples/eve) | [eve](https://eve.dev) | A custom eve channel for Lumen agent sessions, install flow, and tools that write step fields and complete the step |

More frameworks will follow. Each example is self-contained: copy the folder and start from there.

## How an agent works with Lumen

```text
 manifest ──▶ OAuth application ──▶ install (actor=app) ──▶ app user
                                                               │
                          person assigns a step                │
                                                               ▼
 your agent ◀── AgentSessionEvent webhook (created) ──── agent session
     │
     ├── POST /v1/agent-sessions/{id}/activities   thought, action, elicitation, error
     ├── POST /v1/agent-sessions/{id}/fields       save step field values
     └── POST /v1/agent-sessions/{id}/activities   response: completes the step
```

1. **Create the app from the manifest.** In Lumen, open Settings → Developers → Create from manifest and paste the example's `lumen.manifest.json`, or open `https://app.lumen.run/apps/new?manifest=<url-encoded JSON>`. Copy the client ID and secret.
2. **Install it.** An org admin opens the agent's install URL. Lumen asks for consent and creates the app user for that organization.
3. **Assign it a step.** Add the agent as the assignee of a process step. When a request reaches that step, Lumen sends a `created` webhook with the request context and the step's JSON Schema.
4. **Do the work.** Acknowledge with a `thought` within 10 seconds, ask people with `elicitation`, and finish with a `response`. Follow-ups from people arrive as `prompted` webhooks.

The agent gets its API tokens with the `client_credentials` grant and the organization id from the webhook, so it doesn't need to store tokens.

## The app manifest

The manifest is a small YAML or JSON document modelled on Slack's app manifests. See [`manifest/`](manifest) for the full reference and the [JSON Schema](manifest/lumen-app-manifest.schema.json).

```json
{
  "$schema": "https://raw.githubusercontent.com/dotindustries/lumen.agents/main/manifest/lumen-app-manifest.schema.json",
  "display_information": {
    "name": "My agent",
    "description": "Triages purchase requests."
  },
  "oauth_config": {
    "redirect_urls": ["https://my-agent.example.com/oauth/callback"],
    "scopes": { "app": ["read", "write", "assignable", "realtime"] }
  },
  "settings": {
    "event_subscriptions": { "request_url": "https://my-agent.example.com/webhook" },
    "distribution": "private"
  }
}
```

## Documentation

- [Agents in Lumen](https://lumen.run/docs/developers/agents)
- [Agent sessions](https://lumen.run/docs/developers/sessions)
- [OAuth](https://lumen.run/docs/developers/oauth)

## Contributing

Examples for other agent frameworks are welcome. Keep each one in its own folder under `examples/`, include a `lumen.manifest.json`, and implement the same session flow: acknowledge, work, ask when needed, complete with a `response`.

## License

[Apache 2.0](LICENSE)
