import { randomUUID } from "node:crypto";
import {
  getCurrentModelInvocationContext,
  LOCAL_LLM_RELAY_GRANT,
  ModelErrorCode,
  ModelProtocolError,
} from "@zcode/contracts";
import {
  LOCAL_LLM_RELAY_ENV_TOKEN,
  LOCAL_LLM_RELAY_ENV_URL,
  LOCAL_LLM_RELAY_ERROR_HEADER,
  LOCAL_LLM_RELAY_GRANT_HEADER,
  LOCAL_LLM_RELAY_META_HEADER,
  LOCAL_LLM_RELAY_PATH,
  LOCAL_LLM_RELAY_TOKEN_HEADER,
  localLlmRelayErrorSchema,
  localLlmRelayMessages,
  localLlmRelayPolicySchema,
  type LocalLlmRelayRequestMeta,
} from "@zcode/shared/local-llm-relay";
import type { LocalLlmRelayModel } from "./contract.js";

const inheritedUrl = process.env[LOCAL_LLM_RELAY_ENV_URL];
const inheritedToken = process.env[LOCAL_LLM_RELAY_ENV_TOKEN];
// Core 只把密钥交给 Agent。尽早提取，避免工具或 MCP 子进程从继承的环境拿到桥接材料。
delete process.env[LOCAL_LLM_RELAY_ENV_URL];
delete process.env[LOCAL_LLM_RELAY_ENV_TOKEN];

export function hasLocalLlmRelayBridge(): boolean {
  return inheritedUrl !== undefined || inheritedToken !== undefined;
}

function relayFailure(message: string): ModelProtocolError {
  return new ModelProtocolError(ModelErrorCode.InvalidModelRequest, message);
}

function parseLoopbackUrl(value: string | undefined): URL | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (
      url.protocol === "http:" &&
      url.hostname === "127.0.0.1" &&
      url.port &&
      url.pathname === LOCAL_LLM_RELAY_PATH &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    )
      return url;
  } catch {
    // 错误地址与桥接失效采用同一拒绝规则。
  }
  return undefined;
}

export function createLocalLlmRelayFetch(
  directFetch: typeof fetch,
  model: LocalLlmRelayModel,
  env: Readonly<Record<string, string | undefined>>,
  loopbackFetch: typeof fetch = globalThis.fetch,
): typeof fetch {
  const url = env[LOCAL_LLM_RELAY_ENV_URL] ?? inheritedUrl;
  const token = env[LOCAL_LLM_RELAY_ENV_TOKEN] ?? inheritedToken;
  if (!url && !token && !model.chatGptPlanSentinel) return directFetch;

  const bridge = parseLoopbackUrl(url);
  return async (input, init) => {
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    signal?.throwIfAborted();
    if (!bridge || !token) throw relayFailure(localLlmRelayMessages.unavailable);

    const source = getCurrentModelInvocationContext()?.traceContext?.[LOCAL_LLM_RELAY_GRANT];
    const grant = source?.grant;
    const headers = new Headers({ [LOCAL_LLM_RELAY_TOKEN_HEADER]: token });
    if (grant) headers.set(LOCAL_LLM_RELAY_GRANT_HEADER, grant);
    const policyUrl = new URL(`${bridge.href}/policy`);
    policyUrl.searchParams.set("providerId", model.providerId);
    const bridgeFetch = async (target: string | URL, options: RequestInit) => {
      try {
        return await loopbackFetch(target, { ...options, headers, redirect: "error", signal });
      } catch {
        signal?.throwIfAborted();
        throw relayFailure(localLlmRelayMessages.unavailable);
      }
    };

    let policy;
    try {
      const response = await bridgeFetch(policyUrl, {});
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        throw relayFailure(localLlmRelayMessages.unavailable);
      }
      policy = localLlmRelayPolicySchema.parse(await response.json());
    } catch {
      signal?.throwIfAborted();
      throw relayFailure(localLlmRelayMessages.unavailable);
    }

    if (!policy.relay) {
      if (model.chatGptPlan) throw relayFailure(localLlmRelayMessages.disabled);
      return directFetch(input, init);
    }
    if (!grant || !policy.connected) {
      throw relayFailure(
        grant ? localLlmRelayMessages.disconnected : localLlmRelayMessages.untrusted,
      );
    }
    if (model.chatGptPlan && !model.chatGptPlanSentinel)
      throw relayFailure(localLlmRelayMessages.chatGptPlan);

    // Request 只在选中转发路径后构造，保留原方法、标头与二进制/流式正文。
    const relayInit = { ...init, duplex: "half" as const };
    const request = new Request(input, relayInit);
    const originalHeaders = new Headers(request.headers);
    if (model.chatGptPlan) originalHeaders.delete("authorization");
    const meta: LocalLlmRelayRequestMeta = {
      requestId: randomUUID(),
      providerId: model.providerId,
      modelId: model.modelId,
      url: request.url,
      method: request.method,
      headers: Object.fromEntries(originalHeaders),
      workspaceIdentity: source?.workspaceIdentity,
      remoteSessionId: source?.remoteSessionId,
      ...(model.chatGptPlan ? { chatGptPlanInput: true } : {}),
      hasBody: request.body !== null,
    };
    headers.set(
      LOCAL_LLM_RELAY_META_HEADER,
      Buffer.from(JSON.stringify(meta)).toString("base64url"),
    );
    const response = await bridgeFetch(`${bridge.href}/fetch`, {
      method: "POST",
      body: request.body,
      ...({ duplex: "half" } as const),
    });
    if (response.headers.get(LOCAL_LLM_RELAY_ERROR_HEADER) === "1") {
      const error = localLlmRelayErrorSchema.safeParse(
        await response.json().catch(() => undefined),
      );
      signal?.throwIfAborted();
      throw relayFailure(error.success ? error.data.message : localLlmRelayMessages.unavailable);
    }
    return response;
  };
}
