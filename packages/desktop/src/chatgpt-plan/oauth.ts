import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { net } from "electron";
import { z } from "zod";
import {
  CHATGPT_PLAN_API,
  chatGptPlanModelSchema,
  chatGptPlanReasoningEffortSchema,
  type ChatGptPlanIssue,
} from "@zcode/shared/chatgpt-plan";

const ISSUER = "https://auth.openai.com";
const TOKEN_ENDPOINT = ISSUER + "/api/accounts/oauth/token";
const CALLBACK_HOST = "127.0.0.1";
const CALLBACK_PATH = "/auth/callback";
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 15_000;
const ID_TOKEN_CLOCK_SKEW_SECONDS = 5 * 60;
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const SCOPES = "openid profile email offline_access resource.invoke " + PLAN_SCOPE;
const INITIAL_CLIENT = "dynamic_agent_client";
const REFRESH_TERMINAL_ERRORS = new Set([
  "invalid_grant",
  "invalid_refresh_token",
  "token_expired",
  "refresh_token_expired",
  "refresh_token_invalidated",
  "refresh_token_reused",
]);

export const issuedClientIdSchema = z
  .string()
  .regex(/^[a-zA-Z0-9._~-]{1,256}$/)
  .refine((value) => value !== INITIAL_CLIENT);
export const grantSchema = z
  .object({
    accessToken: z.string().min(1),
    refreshToken: z.string().min(1).optional(),
    idToken: z.string().min(1),
    expiresAt: z.number().positive(),
    scopes: z.array(z.string()),
  })
  .strict();
export type Grant = z.infer<typeof grantSchema>;
export const registrationSchema = z
  .object({
    connectionId: z.string().uuid(),
    clientId: issuedClientIdSchema,
    subject: z.string().min(1).optional(),
    email: z.string().min(1).max(320).optional(),
  })
  .strict();
export type Registration = z.infer<typeof registrationSchema>;

const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  id_token: z.string().min(1).optional(),
  token_type: z.string().regex(/^bearer$/i),
  expires_in: z.number().int().positive(),
  scope: z.string().optional(),
});
const publicKeySchema = z.object({
  kty: z.literal("RSA"),
  kid: z.string().min(1),
  alg: z.literal("RS256").optional(),
  use: z.literal("sig").optional(),
  n: z.string().min(1),
  e: z.string().min(1),
});
const oidcTokenSchema = z.object({
  iss: z.literal(ISSUER),
  aud: z.union([z.string(), z.array(z.string())]),
  azp: z.string().optional(),
  sub: z.string().min(1),
  exp: z.number().finite(),
  iat: z.number().finite().optional(),
  nonce: z.string().min(1),
  // 邮件地址只用于展示。可选声明缺失或异常时仍按 sub 验证本机账号。
  email: z.string().trim().min(1).max(320).optional().catch(undefined),
});
const tokenHeaderSchema = z.object({ alg: z.literal("RS256"), kid: z.string().min(1) });
const openAiModelSchema = z.object({
  slug: chatGptPlanModelSchema.shape.id,
  display_name: chatGptPlanModelSchema.shape.name,
  visibility: z.literal("list"),
  supported_in_api: z.boolean().optional().catch(undefined),
  context_window: chatGptPlanModelSchema.shape.contextWindow.catch(undefined),
  input_modalities: z.array(z.string()).optional().catch(undefined),
  supported_reasoning_levels: z
    .array(z.object({ effort: z.string() }))
    .optional()
    .catch(undefined),
});

export class ChatGptPlanError extends Error {
  constructor(readonly issue: ChatGptPlanIssue) {
    super(issue);
  }
}

export function hasPlanScope(grant: Grant): boolean {
  return grant.scopes.includes(PLAN_SCOPE);
}

async function request(url: string | URL, init?: RequestInit): Promise<Response> {
  try {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    // Node fetch 绕过设置页配置的代理和 CA，浏览器授权返回后换证可能失败。
    // net.fetch 复用已应用桌面网络策略的默认 Session。
    return await net.fetch(url.toString(), {
      ...init,
      bypassCustomProtocolHandlers: true,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: init?.signal ? AbortSignal.any([timeout, init.signal]) : timeout,
    });
  } catch {
    throw new ChatGptPlanError("unavailable");
  }
}

function sameValue(expected: string, actual: string | null): boolean {
  const expectedBytes = Buffer.from(expected);
  const actualBytes = Buffer.from(actual ?? "");
  return expectedBytes.length === actualBytes.length && timingSafeEqual(expectedBytes, actualBytes);
}

async function listenForCallback(state: string, signal: AbortSignal) {
  let redirectUri: string;
  let finished = false;
  const result = Promise.withResolvers<{ code: string; issuedClientId: string | null }>();
  // 浏览器未成功打开或提前取消时，也会释放 listener 和待完成的回调。
  void result.promise.catch(() => {});
  const close = () => {
    server.close();
    signal.removeEventListener("abort", abort);
  };
  const abort = () => {
    finished = true;
    result.reject(new ChatGptPlanError("unavailable"));
    close();
    server.closeAllConnections();
  };
  const server = createServer(
    { headersTimeout: REQUEST_TIMEOUT_MS, requestTimeout: REQUEST_TIMEOUT_MS },
    (req, res) => {
      const expected = new URL(redirectUri);
      const callback = URL.parse(req.url ?? "/", expected);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Connection", "close");
      if (
        finished ||
        !callback ||
        req.method !== "GET" ||
        req.headers.host !== expected.host ||
        callback.origin !== expected.origin ||
        callback.pathname !== CALLBACK_PATH ||
        ["state", "code", "error", "client_id"].some(
          (parameter) => callback.searchParams.getAll(parameter).length > 1,
        ) ||
        !sameValue(state, callback.searchParams.get("state"))
      ) {
        res.writeHead(400).end("Invalid ZCode authorization response.");
        return;
      }
      const error = callback.searchParams.get("error");
      const code = callback.searchParams.get("code");
      if (!error && !code) {
        res.writeHead(400).end("Missing authorization code.");
        return;
      }
      finished = true;
      // 结算会进入外层 finally 关闭监听。先 flush 结果页，避免拒绝授权时浏览器收到连接重置。
      res.writeHead(200).end("Return to ZCode to view the connection status.", () => {
        close();
        if (error) {
          result.reject(new ChatGptPlanError(error === "access_denied" ? "denied" : "unavailable"));
        } else if (code) {
          result.resolve({ code, issuedClientId: callback.searchParams.get("client_id") });
        }
      });
    },
  );
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, CALLBACK_HOST, () => {
        server.off("error", reject);
        server.on("error", abort);
        resolve();
      });
    });
    const bound = server.address();
    if (!bound || typeof bound === "string") throw new ChatGptPlanError("unavailable");
    redirectUri = "http://" + CALLBACK_HOST + ":" + bound.port + CALLBACK_PATH;
    signal.addEventListener("abort", abort, { once: true });
    signal.throwIfAborted();
    return { redirectUri, wait: result.promise, close };
  } catch (error) {
    close();
    throw error;
  }
}

function jwtPart(raw: string | undefined): unknown {
  if (!raw || !/^[a-zA-Z0-9_-]+$/.test(raw)) throw new Error("Invalid OAuth token format");
  return JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
}

async function verifyIdentity(
  idToken: string,
  clientId: string,
  nonce: string,
  signal: AbortSignal,
) {
  const [header, payload, signature, ...rest] = idToken.split(".");
  try {
    if (!header || !payload || !signature || rest.length || idToken.length > 32_768)
      throw new Error();
    const { kid } = tokenHeaderSchema.parse(jwtPart(header));
    const response = await request(ISSUER + "/.well-known/jwks.json", { signal });
    if (!response.ok) throw new Error();
    const keys = z.object({ keys: z.array(z.unknown()) }).parse(await response.json()).keys;
    const jwk = keys
      .map((key) => publicKeySchema.safeParse(key))
      .find((key) => key.success && key.data.kid === kid);
    if (
      !jwk?.success ||
      !verify(
        "RSA-SHA256",
        Buffer.from(header + "." + payload),
        createPublicKey({ key: jwk.data, format: "jwk" }),
        Buffer.from(signature, "base64url"),
      )
    ) {
      throw new Error();
    }
    const identity = oidcTokenSchema.parse(jwtPart(payload));
    const audience = [identity.aud].flat();
    const now = Date.now() / 1000;
    if (
      !audience.includes(clientId) ||
      ((audience.length > 1 || identity.azp !== undefined) && identity.azp !== clientId) ||
      identity.exp <= now - ID_TOKEN_CLOCK_SKEW_SECONDS ||
      (identity.iat !== undefined && identity.iat > now + ID_TOKEN_CLOCK_SKEW_SECONDS) ||
      !sameValue(nonce, identity.nonce)
    )
      throw new Error();
    return identity;
  } catch {
    throw new ChatGptPlanError("unavailable");
  }
}

async function tokenRequest(fields: URLSearchParams, signal?: AbortSignal) {
  fields.set("resource", CHATGPT_PLAN_API);
  const response = await request(TOKEN_ENDPOINT, { method: "POST", body: fields, signal });
  if (!response.ok) {
    const parsed = z
      .object({ error: z.string() })
      .safeParse(await response.json().catch(() => null));
    if (
      parsed.success &&
      fields.get("grant_type") === "refresh_token" &&
      REFRESH_TERMINAL_ERRORS.has(parsed.data.error)
    )
      throw new ChatGptPlanError("sessionExpired");
    throw new ChatGptPlanError("unavailable");
  }
  const tokens = tokenSchema.safeParse(await response.json().catch(() => null));
  if (!tokens.success) throw new ChatGptPlanError("unavailable");
  return tokens.data;
}

export async function connectChatGptPlan(input: {
  hostId: string;
  saved?: Registration;
  idTokenHint?: string;
  requestConsent?: boolean;
  openBrowser: (url: string) => Promise<void>;
  saveRegistration: (clientId: string) => Promise<void>;
  signal: AbortSignal;
}): Promise<{ clientId: string; subject: string; email?: string; grant: Grant }> {
  const signal = AbortSignal.any([input.signal, AbortSignal.timeout(SIGN_IN_TIMEOUT_MS)]);
  const state = randomBytes(32).toString("base64url");
  const nonce = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const callback = await listenForCallback(state, signal);
  try {
    const authorize = new URL(ISSUER + "/api/accounts/authorize");
    authorize.search = new URLSearchParams({
      client_id: input.saved?.clientId ?? INITIAL_CLIENT,
      ext_agent_host_id: input.hostId,
      response_type: "code",
      redirect_uri: callback.redirectUri,
      scope: SCOPES,
      resource: CHATGPT_PLAN_API,
      state,
      nonce,
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    }).toString();
    if (!input.saved) authorize.searchParams.set("agent_name_hint", "ZCode");
    if (input.idTokenHint) authorize.searchParams.set("id_token_hint", input.idTokenHint);
    if (input.requestConsent && input.saved) authorize.searchParams.set("prompt", "consent");
    await input.openBrowser(authorize.href);
    const { code, issuedClientId } = await callback.wait;
    signal.throwIfAborted();
    if (input.saved && issuedClientId && issuedClientId !== input.saved.clientId) {
      throw new ChatGptPlanError("accountMismatch");
    }
    const clientId = issuedClientIdSchema.parse(issuedClientId ?? input.saved?.clientId);
    await input.saveRegistration(clientId);
    const tokens = await tokenRequest(
      new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        code_verifier: verifier,
        redirect_uri: callback.redirectUri,
      }),
      signal,
    );
    if (!tokens.id_token) throw new ChatGptPlanError("unavailable");
    const identity = await verifyIdentity(tokens.id_token, clientId, nonce, signal);
    if (input.saved?.subject && input.saved.subject !== identity.sub) {
      throw new ChatGptPlanError("accountMismatch");
    }
    return {
      clientId,
      subject: identity.sub,
      email: identity.email,
      grant: {
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        idToken: tokens.id_token,
        expiresAt: Date.now() + tokens.expires_in * 1000,
        scopes: tokens.scope?.split(/\s+/u).filter(Boolean) ?? [],
      },
    };
  } finally {
    callback.close();
  }
}

export async function refreshChatGptPlan(registration: Registration, grant: Grant): Promise<Grant> {
  if (!grant.refreshToken) throw new ChatGptPlanError("sessionExpired");
  const tokens = await tokenRequest(
    new URLSearchParams({
      grant_type: "refresh_token",
      client_id: registration.clientId,
      refresh_token: grant.refreshToken,
    }),
  );
  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? grant.refreshToken,
    // 重新授权的 hint 只使用已经验证过的 ID token。
    idToken: grant.idToken,
    expiresAt: Date.now() + tokens.expires_in * 1000,
    scopes: tokens.scope?.split(/\s+/u).filter(Boolean) ?? grant.scopes,
  };
}

export async function listChatGptPlanModels(grant: Grant) {
  const response = await request(CHATGPT_PLAN_API + "/models", {
    headers: { Authorization: "Bearer " + grant.accessToken },
  });
  if (response.status === 401) throw new ChatGptPlanError("sessionExpired");
  if (!response.ok) throw new ChatGptPlanError("unavailable");
  const { models } = z
    .object({ models: z.array(z.unknown()).max(1000) })
    .parse(await response.json());
  const seen = new Set<string>();
  return models.flatMap((entry) => {
    const result = openAiModelSchema.safeParse(entry);
    if (!result.success || result.data.supported_in_api === false || seen.has(result.data.slug))
      return [];
    const model = result.data;
    seen.add(model.slug);
    const reasoningEfforts = chatGptPlanReasoningEffortSchema.options.filter((effort) =>
      model.supported_reasoning_levels?.some((level) => level.effort === effort),
    );
    return [
      {
        id: model.slug,
        name: model.display_name,
        ...(model.context_window ? { contextWindow: model.context_window } : {}),
        ...(model.input_modalities
          ? { supportsImage: model.input_modalities.includes("image") }
          : {}),
        ...(reasoningEfforts.length ? { reasoningEfforts } : {}),
      },
    ];
  });
}

export async function revokeChatGptPlan(
  registration: Registration,
  grant: Grant,
): Promise<boolean> {
  if (!grant.refreshToken) return false;
  try {
    const discovery = await request(ISSUER + "/.well-known/openid-configuration");
    if (!discovery.ok) return false;
    const { revocation_endpoint: endpoint } = z
      .object({
        issuer: z.literal(ISSUER),
        revocation_endpoint: z.url(),
      })
      .parse(await discovery.json());
    const url = new URL(endpoint);
    if (url.origin !== ISSUER || url.username || url.password || url.hash || url.search)
      return false;
    const body = new URLSearchParams({
      token: grant.refreshToken,
      token_type_hint: "refresh_token",
      client_id: registration.clientId,
    });
    for (const backoff of [0, 350, 1000]) {
      if (backoff) await delay(backoff);
      const response = await request(url, { method: "POST", body }).catch(() => undefined);
      if (response?.status === 200) return true;
      if (response && response.status < 500) return false;
    }
  } catch {
    // 留给用户通过 ChatGPT 连接管理页确认撤销。
  }
  return false;
}
