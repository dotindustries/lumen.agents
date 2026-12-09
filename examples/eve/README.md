# Lumen agent with eve

A [Lumen](https://lumen.run) agent built with [eve](https://eve.dev). People assign it a process step; it reads the request, fills in the step's fields, asks when it needs a person, and completes the step.

## What's inside

```text
lumen.manifest.json          Lumen app manifest: create the OAuth app in one paste
agent/
  agent.ts                   model
  instructions.md            how the agent works on Lumen steps
  channels/lumen.ts          Lumen channel: install flow, webhook, activities
  channels/eve.ts            eve's HTTP API and TUI for local testing
  tools/write_step_fields.ts save step field values
  tools/complete_step.ts     finish the step with a response
  tools/get_session_history.ts  read the session's conversation
  lib/lumen.ts               Lumen API client, tokens, install (PKCE)
scripts/manifest-link.mjs    prints a "create app" link for your URL
```

The Lumen channel exposes three routes:

| Route | Purpose |
| --- | --- |
| `GET /eve/v1/lumen/install` | Sends an org admin to Lumen to install the agent (`actor=app`, PKCE) |
| `GET /eve/v1/lumen/oauth/callback` | Finishes the install |
| `POST /eve/v1/lumen/webhook` | Verifies the signature and receives `AgentSessionEvent` webhooks |

How a session runs:

1. `created` arrives. The channel checks the event is for this app, loads the session from Lumen to confirm it belongs to this app user, posts a `thought` to acknowledge, and starts an eve session keyed on the Lumen session id with the request context as the first message.
2. While the agent works, each visible tool call is posted as an `action`.
3. Text replies are posted as an `elicitation`: a question for the people on the request. Their answer arrives as a `prompted` webhook and continues the same eve session.
4. `complete_step` posts the `response` with the field values, which completes the step in Lumen.
5. A `stop` signal cancels the running turn. Failures are posted as an `error`.

Tokens come from the `client_credentials` grant for the organization in the webhook, cached in memory, so there is no token store to run.

## Run it

You need Node.js 24 or newer and a public https URL that reaches your machine, because Lumen calls the webhook and only accepts https redirect URLs. Any tunnel works, for example:

```bash
npx cloudflared tunnel --url http://127.0.0.1:2000
```

1. Install dependencies and set the public URL:

   ```bash
   npm install
   cp .env.example .env.local
   # set PUBLIC_URL to your tunnel or deployment URL
   ```

2. Create the Lumen app. Print a link that opens Lumen with the manifest filled in:

   ```bash
   npm run manifest -- https://your-tunnel.trycloudflare.com
   ```

   Open the link, check the summary, and create the app. Copy the client ID, the client secret and the webhook signing secret into `.env.local` as `LUMEN_CLIENT_ID`, `LUMEN_CLIENT_SECRET` and `LUMEN_WEBHOOK_SECRET`. You can also paste `lumen.manifest.json` in Settings → Developers → Create from manifest after replacing `https://your-agent.example.com`.

3. Give the agent a model. `eve link` connects the project to Vercel AI Gateway, or set `AI_GATEWAY_API_KEY` in `.env.local`. Change the model in `agent/agent.ts`.

4. Start the agent:

   ```bash
   npm run dev
   ```

5. Install it: as an org admin, open `https://<PUBLIC_URL>/eve/v1/lumen/install` and approve.

6. In Lumen, make the agent the assignee of a process step and start a request. The agent's activities show up on the request.

## Deploy

```bash
eve link
eve deploy
```

Set `LUMEN_CLIENT_ID`, `LUMEN_CLIENT_SECRET`, `LUMEN_WEBHOOK_SECRET` and `PUBLIC_URL` in the deployment, and update the redirect and webhook URLs: create a new app from the manifest with the production URL, or keep one app per environment.

## Make it yours

- **Instructions.** `agent/instructions.md` holds the working rules. Add your domain knowledge there.
- **Tools.** Add files under `agent/tools/`. Use `lumenSessionFrom(ctx)` to get the organization and session ids, and `lumenFetch` to call the Lumen API as the agent.
- **Scopes.** Narrow `oauth_config.scopes.app` in the manifest and `LUMEN_SCOPES` together.
- **Model.** Any model eve supports; see [eve models](https://eve.dev/docs/agent-config).

## Environment

| Variable | Required | Default |
| --- | --- | --- |
| `LUMEN_CLIENT_ID` | yes | |
| `LUMEN_CLIENT_SECRET` | yes | |
| `LUMEN_WEBHOOK_SECRET` | yes | |
| `PUBLIC_URL` | yes | |
| `LUMEN_APP_URL` | no | `https://app.lumen.run` |
| `LUMEN_API_URL` | no | `https://api.lumen.run` |
| `LUMEN_SCOPES` | no | `read write assignable realtime` |
