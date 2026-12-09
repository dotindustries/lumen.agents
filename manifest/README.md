# Lumen app manifest

A manifest describes a Lumen OAuth application for an agent: its name, where Lumen redirects after install, the scopes it acts with, and where Lumen sends webhooks. Lumen creates the application from it in one step, like Slack's app manifests.

- Format: YAML or JSON, at most 16,000 characters.
- Schema: [`lumen-app-manifest.schema.json`](lumen-app-manifest.schema.json). Add `"$schema"` to get completion and validation in your editor.
- Version: `_metadata.major_version` is `1`. It's optional today.

## Create an app from a manifest

**In Lumen.** Settings → Developers → **Create from manifest**. Paste the manifest, check the summary, and create. Lumen shows the client ID and secret once.

**From a link.** Open `https://app.lumen.run/apps/new?manifest=<url-encoded JSON>`. Lumen picks your workspace, opens the dialog and fills in the manifest. Nothing is created until an admin confirms. Templates use this for a one-click "Create Lumen app" link; see `npm run manifest` in [`examples/eve`](../examples/eve).

Only organization owners and admins can create applications.

## Fields

```yaml
_metadata:
  major_version: 1

display_information:
  name: Purchase triage            # required, 1-128 characters
  description: Triages purchase requests and drafts the approval summary.
  homepage_url: https://example.com/agent
  icon_url: https://example.com/agent.png

oauth_config:
  redirect_urls:                   # required, 1-10 public https URLs
    - https://agent.example.com/oauth/callback
  scopes:
    app: [read, write, assignable, realtime]

settings:
  event_subscriptions:
    request_url: https://agent.example.com/webhook
  distribution: private            # private (default) or public
```

| Field | Required | Maps to |
| --- | --- | --- |
| `display_information.name` | yes | Application name. The installed app user appears under this name in assignee menus. |
| `display_information.description` | no | Shown on the install consent screen. |
| `display_information.homepage_url` | no | Link on the consent screen. https only. |
| `display_information.icon_url` | no | The app user's avatar. https only. |
| `oauth_config.redirect_urls` | yes | Allowed redirect URIs for the install (authorization code with PKCE). Public https URLs; use a tunnel for local development. |
| `oauth_config.scopes.app` | no | Scopes for the app actor. Also caps what the `client_credentials` grant can issue. Defaults to all four. |
| `settings.event_subscriptions.request_url` | no | Where Lumen POSTs `AgentSessionEvent` webhooks. Without it the agent gets no sessions. |
| `settings.distribution` | no | `private`: only your organization can install it. `public`: other organizations can too. |

Unknown keys are rejected, so a typo doesn't silently drop a setting.

### Scopes

| Scope | Lets the agent |
| --- | --- |
| `read` | Read requests, step schemas, sessions and activities |
| `write` | Post activities, write step fields and complete its own step |
| `assignable` | Appear in the assignee menu, so people can delegate steps to it |
| `realtime` | Receive agent session webhooks |

Agents can't request `admin`.

## Webhooks

Lumen sends `AgentSessionEvent` webhooks with `action: "created"` when a step is assigned to the agent and `action: "prompted"` when a person sends a follow-up or stops the agent (`agentActivity.signal: "stop"`). Each request has an `Idempotency-Key` header. Return a 2xx within 5 seconds and do the work asynchronously. Lumen retries on timeouts, 408, 429 and 5xx.

### Verify webhooks

Lumen signs every webhook with the app's signing secret, following [Standard Webhooks](https://www.standardwebhooks.com/). You get the secret (`whsec_…`) once when you create the app, and you can rotate it in Settings → Developers. Each request has three headers:

| Header | Value |
| --- | --- |
| `webhook-id` | Unique message id, the same across retries |
| `webhook-timestamp` | Unix time in seconds when the message was sent |
| `webhook-signature` | `v1,<signature>`, space-separated when there is more than one |

To verify a request:

1. Base64-decode the part of the secret after `whsec_`. That is the HMAC key.
2. Compute HMAC-SHA256 over `{webhook-id}.{webhook-timestamp}.{raw body}` and base64-encode it.
3. Accept the request when any `v1` signature matches, compared in constant time, and the timestamp is within 5 minutes of now. Reject it otherwise.

Verify the raw body before parsing it. After you rotate the secret, Lumen signs with both the old and the new secret for 24 hours, so you can roll out the new one without dropping webhooks. Any Standard Webhooks library can do the check for you.

After verifying, load the session with your own token (`GET /v1/agent-sessions/{id}`) and check that it belongs to your app user, as the examples do.
