import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createSystemCredentialCipher } from "@zcode/shared/credential-security";
import { atomicWritePrivateTextFile } from "@zcode/shared/node";
import {
  CHATGPT_PLAN_PROVIDER_PREFIX,
  chatGptPlanCatalogSchema,
  chatGptPlanUnavailableMessage,
  type ChatGptPlanAction,
  type ChatGptPlanIssue,
  type ChatGptPlanStatus,
} from "@zcode/shared/chatgpt-plan";
import { z } from "zod";
import type { DesktopChatGptPlan } from "./contract.js";
import {
  ChatGptPlanError,
  connectChatGptPlan,
  grantSchema,
  hasPlanScope,
  listChatGptPlanModels,
  refreshChatGptPlan,
  registrationSchema,
  revokeChatGptPlan,
} from "./oauth.js";

const REFRESH_BEFORE_EXPIRY_MS = 60_000;
const accountSchema = z
  .object({
    hostId: z.string().startsWith("urn:uuid:"),
    registration: registrationSchema.optional(),
    grant: grantSchema.optional(),
    catalog: chatGptPlanCatalogSchema.optional(),
    welcomeAcknowledged: z.literal(true).optional(),
  })
  .strict();
type Account = z.infer<typeof accountSchema>;
const encryptedRecordSchema = z.object({ profile: z.string().min(1) }).strict();

export class ChatGptPlanAccount implements DesktopChatGptPlan {
  readonly #listeners = new Set<(status: ChatGptPlanStatus) => void>();
  #account: Account = { hostId: "urn:uuid:" + randomUUID() };
  #state: "connecting" | "disconnecting" | undefined;
  #pending: AbortController | undefined;
  #committing = false;
  #issue: ChatGptPlanIssue | undefined;
  #loadFlight: Promise<void> | undefined;
  #tail = Promise.resolve();

  constructor(
    readonly options: {
      getFilePath: () => string;
      openBrowser: (url: string) => Promise<void>;
    },
  ) {}

  onDidChange(listener: (status: ChatGptPlanStatus) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  async call(action: ChatGptPlanAction): Promise<ChatGptPlanStatus> {
    await this.#load();
    if (action === "read") return this.#status();
    if (action === "cancel") {
      this.#cancel();
      return this.#status();
    }
    if (this.#state === "disconnecting" || (action === "refresh" && this.#pending))
      return this.#status();

    if (action === "acknowledgeWelcome") {
      await this.#serialize(async () => {
        if (!this.#status().welcomePending) return;
        this.#account = { ...this.#account, welcomeAcknowledged: true };
        try {
          await this.#save(this.#account);
        } catch (error) {
          this.#issue = this.#issueOf(error);
        }
        this.#publish();
      });
      return this.#status();
    }

    if (action === "connect" || action === "connectNew") {
      if (this.#pending || (this.#account.grant && hasPlanScope(this.#account.grant))) {
        return this.#status();
      }
      const controller = new AbortController();
      const requestConsent = this.#issue === "consentRequired";
      this.#pending = controller;
      this.#state = "connecting";
      this.#publish();
      await this.#serialize(async () => {
        try {
          await this.#connect(controller.signal, action === "connectNew", requestConsent);
        } catch (error) {
          if (!controller.signal.aborted) this.#issue = this.#issueOf(error);
        } finally {
          if (this.#pending === controller) {
            this.#pending = undefined;
            if (this.#state === "connecting") this.#state = undefined;
            this.#publish();
          }
        }
      });
      return this.#status();
    }

    if (action === "disconnect") {
      this.#cancel();
      this.#state = "disconnecting";
      this.#publish();
    }
    try {
      await this.#serialize(async () => {
        this.#issue = undefined;
        if (action === "disconnect") await this.#disconnect();
        else await this.#refreshModels();
      });
    } catch (error) {
      this.#issue = this.#issueOf(error);
    } finally {
      if (action === "disconnect") this.#state = undefined;
      this.#publish();
    }
    return this.#status();
  }

  async authorize(providerId: string, modelId: string): Promise<string> {
    await this.#load();
    if (this.#state || !this.#hasModel(providerId, modelId))
      throw new Error(chatGptPlanUnavailableMessage());
    return this.#serialize(async () => {
      try {
        const grant = await this.#renewGrant();
        if (this.#state || !this.#hasModel(providerId, modelId)) throw new Error();
        return grant.accessToken;
      } catch (error) {
        this.#issue = this.#issueOf(error);
        this.#publish();
        throw new Error(chatGptPlanUnavailableMessage());
      }
    });
  }

  #hasModel(providerId: string, modelId: string): boolean {
    const { catalog } = this.#status();
    return catalog?.providerId === providerId && catalog.models.some(({ id }) => id === modelId);
  }

  #status(): ChatGptPlanStatus {
    const { grant, registration, catalog } = this.#account;
    const connected = grant !== undefined && hasPlanScope(grant);
    return {
      phase: this.#state ?? (connected ? "connected" : "disconnected"),
      hasRegistration: registration !== undefined,
      hasSession: grant !== undefined,
      welcomePending: connected && !this.#state && !this.#account.welcomeAcknowledged,
      ...(registration?.email ? { email: registration.email } : {}),
      ...(connected && catalog && this.#state !== "disconnecting" ? { catalog } : {}),
      ...(this.#issue ? { issue: this.#issue } : {}),
    };
  }

  #publish() {
    const status = this.#status();
    for (const listener of this.#listeners) listener(status);
  }

  #issueOf(error: unknown): ChatGptPlanIssue {
    return error instanceof ChatGptPlanError ? error.issue : "unavailable";
  }

  #serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#tail.then(operation);
    this.#tail = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  #cancel() {
    if (!this.#pending || this.#committing) return;
    this.#pending.abort();
    this.#pending = undefined;
    this.#state = undefined;
    this.#publish();
  }

  #load(): Promise<void> {
    return (this.#loadFlight ??= (async () => {
      const path = this.options.getFilePath();
      try {
        const data = encryptedRecordSchema.parse(JSON.parse(await readFile(path, "utf8")));
        const plaintext = await createSystemCredentialCipher({ filePath: path }).decrypt(
          data.profile,
        );
        this.#account = accountSchema.parse(JSON.parse(plaintext));
      } catch (error) {
        if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) {
          this.#issue = "storageUnavailable";
        }
      }
      this.#publish();
    })());
  }

  async #save(account: Account) {
    const filePath = this.options.getFilePath();
    try {
      const profile = await createSystemCredentialCipher({ filePath }).encrypt(
        JSON.stringify(account),
      );
      await atomicWritePrivateTextFile(filePath, JSON.stringify({ profile }));
      this.#account = account;
    } catch {
      throw new ChatGptPlanError("storageUnavailable");
    }
  }

  async #connect(signal: AbortSignal, useNewRegistration: boolean, requestConsent: boolean) {
    signal.throwIfAborted();
    const before = this.#account;
    const saved = useNewRegistration ? undefined : before.registration;
    const connectionId = saved?.connectionId ?? randomUUID();
    this.#issue = undefined;
    // 首次打开浏览器前固定这台设备的标识。
    await this.#save(before);
    signal.throwIfAborted();
    const result = await connectChatGptPlan({
      hostId: before.hostId,
      saved,
      requestConsent:
        requestConsent ||
        (saved !== undefined && before.grant !== undefined && !hasPlanScope(before.grant)),
      idTokenHint: saved ? before.grant?.idToken : undefined,
      openBrowser: this.options.openBrowser,
      signal,
      saveRegistration: async (clientId) => {
        signal.throwIfAborted();
        if (!before.registration) {
          await this.#save({ ...before, registration: { clientId, connectionId } });
        }
      },
    });
    signal.throwIfAborted();
    // 账号切换必须先完成身份校验。操作在此开始写入后即提交，后续退出在同一串行队列执行。
    const { grant, ...identity } = result;
    this.#committing = true;
    try {
      await this.#save({
        hostId: before.hostId,
        welcomeAcknowledged: before.welcomeAcknowledged,
        registration: { ...identity, connectionId },
        grant,
      });
      if (!hasPlanScope(grant)) throw new ChatGptPlanError("consentRequired");
      await this.#refreshModels();
    } finally {
      this.#committing = false;
    }
  }

  async #renewGrant() {
    const { registration, grant } = this.#account;
    if (!registration || !grant || !hasPlanScope(grant))
      throw new ChatGptPlanError("sessionExpired");
    if (grant.expiresAt - Date.now() > REFRESH_BEFORE_EXPIRY_MS) return grant;
    try {
      const renewed = await refreshChatGptPlan(registration, grant);
      if (!hasPlanScope(renewed)) throw new ChatGptPlanError("consentRequired");
      await this.#save({ ...this.#account, grant: renewed });
      return renewed;
    } catch (error) {
      const issue = this.#issueOf(error);
      if (
        issue === "sessionExpired" ||
        issue === "consentRequired" ||
        issue === "storageUnavailable"
      ) {
        // 旋转后的刷新令牌写盘失败时，旧令牌已不能安全继续使用。
        await this.#clearGrant();
      }
      throw error;
    }
  }

  async #refreshModels() {
    try {
      const grant = await this.#renewGrant();
      const models = await listChatGptPlanModels(grant);
      const providerId = CHATGPT_PLAN_PROVIDER_PREFIX + this.#account.registration?.connectionId;
      const previous = this.#account.catalog;
      if (
        previous?.providerId !== providerId ||
        JSON.stringify(previous.models) !== JSON.stringify(models)
      ) {
        await this.#save({
          ...this.#account,
          catalog: { revision: randomUUID(), providerId, models },
        });
      }
      if (models.length === 0) this.#issue = "noModels";
    } catch (error) {
      if (this.#issueOf(error) === "sessionExpired") await this.#clearGrant();
      throw error;
    }
  }

  async #clearGrant() {
    const { hostId, registration, welcomeAcknowledged } = this.#account;
    const cleared = { hostId, registration, welcomeAcknowledged };
    this.#account = cleared;
    await this.#save(cleared);
  }

  async #disconnect() {
    const { registration, grant } = this.#account;
    // 停止发放凭据后再尝试撤销。撤销失败也清除本机令牌。
    const confirmed = registration && grant ? await revokeChatGptPlan(registration, grant) : true;
    await this.#clearGrant();
    if (!confirmed) this.#issue = "revocationUnconfirmed";
  }
}
