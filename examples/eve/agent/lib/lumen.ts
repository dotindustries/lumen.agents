import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const APP_SCOPES = ["read", "write", "assignable", "realtime"] as const;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}. See .env.example.`);
  return value;
}

function trimSlash(value: string) {
  return value.replace(/\/+$/, "");
}

export const lumenConfig = {
  get clientId() {
    return required("LUMEN_CLIENT_ID");
  },
  get clientSecret() {
    return required("LUMEN_CLIENT_SECRET");
  },
  get webhookSecret() {
    return required("LUMEN_WEBHOOK_SECRET");
  },
  get publicUrl() {
    return trimSlash(required("PUBLIC_URL"));
  },
  get appUrl() {
    return trimSlash(process.env.LUMEN_APP_URL ?? "https://app.lumen.run");
  },
  get apiUrl() {
    return trimSlash(process.env.LUMEN_API_URL ?? "https://api.lumen.run");
  },
  get scopes() {
    return (process.env.LUMEN_SCOPES ?? APP_SCOPES.join(" ")).split(/[\s,]+/).filter(Boolean);
  },
  get redirectUri() {
    return `${this.publicUrl}/eve/v1/lumen/oauth/callback`;
  },
};

export class LumenApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
    path: string,
  ) {
    super(`Lumen API ${path} failed with ${status}: ${body.slice(0, 500)}`);
  }
}

type CachedToken = { accessToken: string; expiresAt: number };
const tokens = new Map<string, CachedToken>();

async function tokenRequest(params: Record<string, string>) {
  const response = await fetch(`${lumenConfig.appUrl}/api/auth/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: lumenConfig.clientId,
      client_secret: lumenConfig.clientSecret,
      ...params,
    }),
  });
  const text = await response.text();
  if (!response.ok) throw new LumenApiError(response.status, text, "/oauth2/token");
  return JSON.parse(text) as { access_token: string; expires_in?: number; scope?: string };
}

export async function getAppToken(organizationId: string): Promise<string> {
  const cached = tokens.get(organizationId);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.accessToken;

  const token = await tokenRequest({
    grant_type: "client_credentials",
    org_id: organizationId,
    scope: lumenConfig.scopes.join(" "),
  });
  tokens.set(organizationId, {
    accessToken: token.access_token,
    expiresAt: Date.now() + (token.expires_in ?? 3600) * 1000,
  });
  return token.access_token;
}

export async function lumenFetch<T>(
  organizationId: string,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const send = async () =>
    fetch(`${lumenConfig.apiUrl}/v1${path}`, {
      method: init.method ?? "GET",
      headers: {
        authorization: `Bearer ${await getAppToken(organizationId)}`,
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });

  let response = await send();
  if (response.status === 401) {
    tokens.delete(organizationId);
    response = await send();
  }
  const text = await response.text();
  if (!response.ok) throw new LumenApiError(response.status, text, path);
  return (text ? JSON.parse(text) : undefined) as T;
}

export type ActivityType = "thought" | "action" | "elicitation" | "response" | "error";

export function postActivity(
  organizationId: string,
  sessionId: string,
  activity: {
    type: ActivityType;
    body: string;
    completion?: Record<string, unknown>;
    idempotencyKey?: string;
  },
) {
  return lumenFetch<{ id: string }>(organizationId, `/agent-sessions/${encodeURIComponent(sessionId)}/activities`, {
    method: "POST",
    body: activity,
  });
}

export function writeStepFields(
  organizationId: string,
  sessionId: string,
  values: Record<string, unknown>,
  idempotencyKey?: string,
) {
  return lumenFetch<{ id: string; values: Record<string, unknown> }>(
    organizationId,
    `/agent-sessions/${encodeURIComponent(sessionId)}/fields`,
    { method: "POST", body: { values, idempotencyKey } },
  );
}

export type LumenAgentSession = {
  id: string;
  state: string;
  requestId: string;
  stepId?: string;
  agentId: string;
  organizationId: string;
  stopped?: boolean;
  activities: Array<{ id: string; type: string; body: string; createdAt: string }>;
};

const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

export function verifyWebhook(headers: Headers, body: string, secret: string, now = Date.now()) {
  const id = headers.get("webhook-id");
  const timestamp = headers.get("webhook-timestamp");
  const signatures = headers.get("webhook-signature");
  if (!id || !timestamp || !signatures || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > WEBHOOK_TOLERANCE_SECONDS) return false;

  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();
  return signatures.split(" ").some((entry) => {
    const [version, signature] = entry.split(",", 2);
    if (version !== "v1" || !signature) return false;
    const received = Buffer.from(signature, "base64");
    return received.length === expected.length && timingSafeEqual(received, expected);
  });
}

export function getAgentSession(organizationId: string, sessionId: string) {
  return lumenFetch<LumenAgentSession>(organizationId, `/agent-sessions/${encodeURIComponent(sessionId)}`);
}

export const agentSessionEventSchema = z.object({
  type: z.literal("AgentSessionEvent"),
  action: z.enum(["created", "prompted"]),
  createdAt: z.string(),
  organizationId: z.string().startsWith("org_"),
  oauthClientId: z.string(),
  appUserId: z.string(),
  agentSession: z.object({
    id: z.string(),
    state: z.string(),
    requestId: z.string(),
    stepId: z.string().optional(),
    agentId: z.string(),
    promptContext: z.string().optional(),
    stepSchema: z.unknown().optional(),
  }),
  agentActivity: z
    .object({
      id: z.string(),
      content: z.object({ type: z.literal("prompt"), body: z.string() }),
      signal: z.string().nullable(),
    })
    .optional(),
});

export type AgentSessionEvent = z.infer<typeof agentSessionEventSchema>;

export type LumenSessionMetadata = {
  agentSessionId: string;
  organizationId: string;
  requestId: string;
  stepId: string | null;
  appUserId: string;
};

const sessionMetadataSchema = z.object({
  agentSessionId: z.string(),
  organizationId: z.string(),
  requestId: z.string(),
  stepId: z.string().nullable(),
  appUserId: z.string(),
});

export function lumenSessionFrom(ctx: { channel?: { metadata?: unknown } | null }): LumenSessionMetadata {
  const parsed = sessionMetadataSchema.safeParse(ctx.channel?.metadata);
  if (!parsed.success) {
    throw new Error("This tool only works inside a Lumen agent session.");
  }
  return parsed.data;
}

function base64url(buffer: Buffer) {
  return buffer.toString("base64url");
}

function sign(value: string) {
  return createHmac("sha256", lumenConfig.clientSecret).update(value).digest("base64url");
}

export const INSTALL_COOKIE = "lumen_install";

export function startInstall() {
  const state = base64url(randomBytes(24));
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  const url = new URL(`${lumenConfig.appUrl}/api/auth/oauth2/authorize`);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: lumenConfig.clientId,
    redirect_uri: lumenConfig.redirectUri,
    scope: lumenConfig.scopes.join(" "),
    state,
    actor: "app",
    prompt: "consent",
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  const payload = `${state}.${verifier}`;
  return { url: url.toString(), cookie: `${payload}.${sign(payload)}` };
}

export function readInstallCookie(cookieHeader: string | null, state: string | null) {
  const raw = cookieHeader
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${INSTALL_COOKIE}=`))
    ?.slice(INSTALL_COOKIE.length + 1);
  const [cookieState, verifier, signature] = raw?.split(".") ?? [];
  if (!cookieState || !verifier || !signature || !state) return null;
  const expected = Buffer.from(sign(`${cookieState}.${verifier}`));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  const stateMatches =
    cookieState.length === state.length && timingSafeEqual(Buffer.from(cookieState), Buffer.from(state));
  return stateMatches ? verifier : null;
}

export async function completeInstall(code: string, verifier: string) {
  const token = await tokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: lumenConfig.redirectUri,
    code_verifier: verifier,
  });
  const response = await fetch(`${lumenConfig.apiUrl}/v1/me`, {
    headers: { authorization: `Bearer ${token.access_token}` },
  });
  const text = await response.text();
  if (!response.ok) throw new LumenApiError(response.status, text, "/me");
  return JSON.parse(text) as { id: string; name?: string; orgId?: string };
}
