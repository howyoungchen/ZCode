import type { RequestVerificationReason } from "@zcode/shared";
import { projectAccessTokenFingerprint, isRequestSecurityFailure } from "@zcode/shared";
import { isChatGptPlanProvider } from "@zcode/shared/chatgpt-plan";
import { LOCAL_LLM_RELAY_CHATGPT_SENTINEL_API_KEY } from "@zcode/shared/local-llm-relay";
import type { Logger, ModelRequestAuth } from "@zcode/contracts";
import { RequestVerificationRetry } from "./request-security-edition/recovery.js";
import { inspectProviderFailure } from "./failure-classifier.js";
import {
  getApiCallResponseBody,
  getHttpResponseStatus,
  unwrapRetryError,
} from "./failure-inspection.js";
import type { AiSdkModelTextRequest, ResolvedAiSdkModel } from "./runner-runtime.js";

export class AccountRequestRetry {
  readonly #verification: RequestVerificationRetry;
  readonly #chatGptPlan: boolean;
  #used = false;
  #pending = false;
  #auth?: ModelRequestAuth;

  constructor(
    private readonly request: AiSdkModelTextRequest,
    private readonly model: ResolvedAiSdkModel,
    private readonly logger?: Logger,
  ) {
    this.#verification = new RequestVerificationRetry(request, model);
    this.#chatGptPlan = isChatGptPlanProvider(String(model.providerId));
  }

  get extraAttempts(): number {
    return this.#verification.extraAttempts + Number(this.#used);
  }

  takeReason(): RequestVerificationReason {
    return this.#verification.takeReason();
  }

  prepareRequest(request: AiSdkModelTextRequest): AiSdkModelTextRequest {
    const refresh = request.refreshRuntimeHeadersBeforeAttempt;
    if (!refresh) return request;
    return {
      ...request,
      refreshRuntimeHeadersBeforeAttempt: async (input) => {
        const previous = this.#auth;
        const recover = this.#pending;
        this.#pending = false;
        this.#auth = undefined;
        const token = previous && this.#token(previous);
        const fingerprint =
          recover && token ? await projectAccessTokenFingerprint(token) : undefined;
        const recovery = this.#chatGptPlan
          ? { rejectedChatGptPlanTokenFingerprint: fingerprint }
          : fingerprint && previous?.accountScope
            ? {
                expectedAccountScope: previous.accountScope,
                rejectedProjectTokenFingerprint: fingerprint,
              }
            : {};
        const result = await refresh({ ...input, ...recovery });
        if (
          recover &&
          !this.#chatGptPlan &&
          result.requestAuth?.accountScope !== previous?.accountScope
        )
          throw new Error("project_token_scope_invalidated");
        this.#auth = result.headersApplied ? result.requestAuth : undefined;
        return result;
      },
    };
  }

  claim(error: unknown, blocked = false): boolean {
    if (this.#verification.claim(error, blocked)) return true;
    if (!this.canRecoverAccountToken(error, blocked)) return false;
    this.#used = true;
    this.#pending = true;
    this.logger?.warn("Model account token rejected; refreshing once before retry", {
      event: this.#chatGptPlan
        ? "model.chatgpt_plan.refresh_retry"
        : "model.project_token.refresh_retry",
      providerId: String(this.model.providerId),
      modelId: String(this.model.modelId),
      traceId: this.request.traceContext?.traceId,
      statusCode: 401,
    });
    return true;
  }

  canRecoverAccountToken(error: unknown, blocked = false): boolean {
    if (
      blocked ||
      this.#used ||
      this.request.abortSignal?.aborted ||
      !this.request.refreshRuntimeHeadersBeforeAttempt ||
      !this.#auth ||
      !this.#token(this.#auth)
    )
      return false;
    // 推理 401 只触发一次本机 token 轮换。调用方已经排除输出交付后的重试。
    if (this.#chatGptPlan) {
      return (
        this.#auth.apiKey !== LOCAL_LLM_RELAY_CHATGPT_SENTINEL_API_KEY &&
        getHttpResponseStatus(unwrapRetryError(error)) === 401
      );
    }
    const mode = this.model.accountAccess?.mode;
    return Boolean(
      ["individual-coding-plan", "team-coding-plan", "off-peak"].includes(mode ?? "") &&
      this.#auth.accountScope &&
      isProjectTokenRejection(error),
    );
  }

  #token(auth: ModelRequestAuth): string | undefined {
    return this.model.accountAccess?.mode === "off-peak"
      ? Object.entries(auth.headers ?? {}).find(
          ([key]) => key.toLowerCase() === "x-coding-plan-api-key",
        )?.[1]
      : auth.apiKey;
  }
}

export function isProjectTokenRejection(error: unknown): boolean {
  return (
    getHttpResponseStatus(unwrapRetryError(error)) === 401 &&
    !isOtherAuthRejection(error, new WeakSet<object>())
  );
}

function isOtherAuthRejection(error: unknown, seen: WeakSet<object>): boolean {
  const current = unwrapRetryError(error);
  if (!current || typeof current !== "object" || seen.has(current)) return false;
  seen.add(current);
  const details = inspectProviderFailure(current);
  return (
    isRequestSecurityFailure(getApiCallResponseBody(current), [
      details.providerErrorCode,
      details.providerErrorMessage,
    ]) ||
    ("cause" in current && isOtherAuthRejection(current.cause, seen))
  );
}
