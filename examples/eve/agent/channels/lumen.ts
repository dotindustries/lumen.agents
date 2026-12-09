import { defineChannel, GET, POST } from "eve/channels";

import {
  INSTALL_COOKIE,
  agentSessionEventSchema,
  completeInstall,
  getAgentSession,
  lumenConfig,
  postActivity,
  readInstallCookie,
  startInstall,
  type AgentSessionEvent,
  type LumenSessionMetadata,
  verifyWebhook,
} from "../lib/lumen";

const continuationToken = (agentSessionId: string) => `agent-session:${agentSessionId}`;

type LumenChannelState = {
  agentSessionId: string;
  organizationId: string;
  requestId: string;
  stepId: string | null;
  appUserId: string;
};

function contextBlock(event: AgentSessionEvent) {
  const session = event.agentSession;
  return [
    "<lumen_context>",
    `organization_id: ${event.organizationId}`,
    `agent_session_id: ${session.id}`,
    `request_id: ${session.requestId}`,
    session.stepId ? `step_id: ${session.stepId}` : undefined,
    session.stepSchema ? `step_schema: ${JSON.stringify(session.stepSchema)}` : undefined,
    "</lumen_context>",
  ]
    .filter(Boolean)
    .join("\n");
}

function html(title: string, body: string, status = 200) {
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font-family:system-ui;max-width:32rem;margin:4rem auto;line-height:1.5"><h1>${title}</h1><p>${body}</p></body>`,
    { status, headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

export default defineChannel<LumenChannelState, { state: LumenChannelState }, Record<string, unknown>, LumenSessionMetadata>({
  state: {
    agentSessionId: "",
    organizationId: "",
    requestId: "",
    stepId: null,
    appUserId: "",
  },

  context(state) {
    return { state };
  },

  metadata(state) {
    return {
      agentSessionId: state.agentSessionId,
      organizationId: state.organizationId,
      requestId: state.requestId,
      stepId: state.stepId,
      appUserId: state.appUserId,
    };
  },

  routes: [
    GET<LumenChannelState>("/eve/v1/lumen/install", async () => {
      const { url, cookie } = startInstall();
      return new Response(null, {
        status: 302,
        headers: {
          location: url,
          "set-cookie": `${INSTALL_COOKIE}=${cookie}; Path=/eve/v1/lumen; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
        },
      });
    }),

    GET<LumenChannelState>("/eve/v1/lumen/oauth/callback", async (request) => {
      const url = new URL(request.url);
      const error = url.searchParams.get("error");
      if (error) {
        return html("Install cancelled", escapeHtml(url.searchParams.get("error_description") ?? error), 400);
      }
      const code = url.searchParams.get("code");
      const verifier = readInstallCookie(request.headers.get("cookie"), url.searchParams.get("state"));
      if (!code || !verifier) {
        return html("Install failed", "The install link expired or was opened in another browser. Start again.", 400);
      }
      const me = await completeInstall(code, verifier);
      return new Response(
        `<!doctype html><meta charset="utf-8"><title>Installed</title><body style="font-family:system-ui;max-width:32rem;margin:4rem auto;line-height:1.5"><h1>${escapeHtml(me.name ?? "Your agent")} is installed</h1><p>Assign a process step to it in Lumen to start an agent session.</p></body>`,
        {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "set-cookie": `${INSTALL_COOKIE}=; Path=/eve/v1/lumen; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
          },
        },
      );
    }),

    POST<LumenChannelState>("/eve/v1/lumen/webhook", async (request, { from, waitUntil }) => {
      const body = await request.text();
      if (!verifyWebhook(request.headers, body, lumenConfig.webhookSecret)) {
        return Response.json({ ok: false, error: "invalid signature" }, { status: 401 });
      }
      let payload: unknown = null;
      try {
        payload = JSON.parse(body);
      } catch {}
      const parsed = agentSessionEventSchema.safeParse(payload);
      if (!parsed.success) return Response.json({ ok: false, error: "unsupported event" }, { status: 400 });
      const event = parsed.data;
      if (event.oauthClientId !== lumenConfig.clientId) {
        return Response.json({ ok: false, error: "unknown app" }, { status: 403 });
      }

      const session = await getAgentSession(event.organizationId, event.agentSession.id).catch(() => null);
      if (!session || session.agentId !== event.appUserId || session.organizationId !== event.organizationId) {
        return Response.json({ ok: false, error: "unknown session" }, { status: 403 });
      }

      const target = from(continuationToken(session.id));
      const auth = {
        authenticator: "lumen",
        principalType: "service" as const,
        principalId: event.appUserId,
        attributes: { organizationId: event.organizationId },
      };

      if (event.action === "prompted") {
        const activity = event.agentActivity;
        if (!activity) return Response.json({ ok: true });
        if (activity.signal === "stop") {
          await target.cancel().catch(() => undefined);
          return Response.json({ ok: true });
        }
        await target.send(activity.content.body, {
          auth,
          idempotencyKey: `lumen:prompted:${activity.id}`,
        });
        return Response.json({ ok: true });
      }

      waitUntil(
        postActivity(event.organizationId, session.id, {
          type: "thought",
          body: "Reading the request and the step.",
          idempotencyKey: `ack:${session.id}`,
        }).catch((error) => console.error("[lumen] acknowledge failed", error)),
      );

      await target.send(event.agentSession.promptContext ?? "Work on the step assigned to you.", {
        auth,
        context: [contextBlock(event)],
        title: `Lumen ${session.requestId}`,
        state: {
          agentSessionId: session.id,
          organizationId: event.organizationId,
          requestId: session.requestId,
          stepId: session.stepId ?? null,
          appUserId: event.appUserId,
        },
        idempotencyKey: `lumen:created:${session.id}`,
      });
      return Response.json({ ok: true });
    }),
  ],

  events: {
    "call.requested"(event, ctx) {
      const { capability, callId } = event.data;
      if (capability.hidden || !ctx.channel.state.agentSessionId) return;
      ctx.waitUntil(
        postActivity(ctx.channel.state.organizationId, ctx.channel.state.agentSessionId, {
          type: "action",
          body: capability.label ?? capability.name,
          idempotencyKey: `call:${callId}`,
        }).catch((error) => console.error("[lumen] action activity failed", error)),
      );
    },

    async "content.completed"(event, ctx) {
      const { phase, kind, value, partId } = event.data;
      if (phase !== "reply" || kind !== "text" || typeof value !== "string" || !value.trim()) return;
      if (!ctx.channel.state.agentSessionId) return;
      await postActivity(ctx.channel.state.organizationId, ctx.channel.state.agentSessionId, {
        type: "elicitation",
        body: value,
        idempotencyKey: `reply:${partId}`,
      });
    },

    async "session.ended"(event, ctx) {
      if (!event.data.error || !ctx.channel.state.agentSessionId) return;
      await postActivity(ctx.channel.state.organizationId, ctx.channel.state.agentSessionId, {
        type: "error",
        body: "The agent stopped because of an error. Reassign the step to try again.",
        idempotencyKey: `ended:${ctx.session.id}`,
      });
    },

    async "turn.settled"(event, ctx) {
      if (event.data.outcome !== "failed" || !ctx.channel.state.agentSessionId) return;
      await postActivity(ctx.channel.state.organizationId, ctx.channel.state.agentSessionId, {
        type: "error",
        body: "Something went wrong while working on this step. Send a message to try again.",
        idempotencyKey: `error:${event.data.turnId}`,
      });
    },
  },
});
