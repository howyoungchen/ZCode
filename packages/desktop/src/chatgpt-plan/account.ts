import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { projectAccessTokenFingerprint } from "@zcode/shared";
import {
  createSystemCredentialCipher,
  writeCredentialRecordLocked,
} from "@zcode/shared/credential-security";
import {
  captureCredentialFileGuard,
  withCredentialFileMutation,
  withFileLock,
  type CredentialFileGuard,
} from "@zcode/shared/node";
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
const encryptedRecordSchema = z.object({ profile: z.string().min(1).optional() }).strict();

export class ChatGptPlanAccount implements DesktopChatGptPlan {
  readonly #listeners = new Set<(status: ChatGptPlanStatus) => void>();
  #account: Account = { hostId: "urn:uuid:" + randomUUID() };
  #state: "connecting" | "disconnecting" | undefined;
  #pending: AbortController | undefined;
  #committing = false;
  #issue: ChatGptPlanIssue | undefined;
  #loadFlight: Promise<void> | undefined;
  #storageGuard: CredentialFileGuard | undefined;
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
    // 读取失败时保留原文件及设备身份，避免以新注册覆盖暂不可读的凭据。
    if (!this.#storageGuard) return this.#status();
    if (this.#state === "disconnecting" || (action === "refresh" && this.#pending))
      return this.#status();

    if (action === "acknowledgeWelcome") {
      await this.#serialize(async () => {
        if (!this.#status().welcomePending) return;
        try {
          await this.#save({ ...this.#account, welcomeAcknowledged: true });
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

  async authorize(
    providerId: string,
    modelId: string,
    rejectedTokenFingerprint?: string,
  ): Promise<string> {
    await this.#load();
    if (this.#state || !this.#storageGuard || !this.#hasModel(providerId, modelId))
      throw new Error(chatGptPlanUnavailableMessage());
    return this.#serialize(async () => {
      // 等待串行任务期间，连接或模型目录可能已被替换。拒绝过期引用时不修改账号状态。
      const guard = this.#storageGuard;
      if (!guard || this.#state || !this.#hasModel(providerId, modelId))
        throw new Error(chatGptPlanUnavailableMessage());
      let grant: NonNullable<Account["grant"]>;
      try {
        grant = await guard(async () => {
          const current = this.#account.grant;
          // 并发请求可能已经完成轮换，只强制续期收到 401 的那一代。
          const force = Boolean(
            rejectedTokenFingerprint &&
            current &&
            (await projectAccessTokenFingerprint(current.accessToken)) === rejectedTokenFingerprint,
          );
          return this.#renewGrant(force);
        });
      } catch (error) {
        this.#invalidateChangedStorage(error);
        this.#issue = this.#issueOf(error);
        this.#publish();
        throw new Error(chatGptPlanUnavailableMessage());
      }
      if (this.#state || !this.#hasModel(providerId, modelId))
        throw new Error(chatGptPlanUnavailableMessage());
      return grant.accessToken;
    });
  }

  #hasModel(providerId: string, modelId: string): boolean {
    const { catalog } = this.#status();
    return catalog?.providerId === providerId && catalog.models.some(({ id }) => id === modelId);
  }

  #status(): ChatGptPlanStatus {
    const { grant, registration, catalog } = this.#storageGuard
      ? this.#account
      : { grant: undefined, registration: undefined, catalog: undefined };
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
    for (const listener of this.#listeners) {
      try {
        listener(status);
      } catch {
        // 单个已退出的消费端不能打断其余窗口接收状态。
      }
    }
  }

  #issueOf(error: unknown): ChatGptPlanIssue {
    if ((error as NodeJS.ErrnoException | null)?.code === "ZCODE_CREDENTIAL_STORE_CHANGED")
      return "storageUnavailable";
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
        await withFileLock(path, async () => {
          const guard = await captureCredentialFileGuard(path);
          const raw = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
            if (error.code === "ENOENT") return "{}";
            throw error;
          });
          const { profile } = encryptedRecordSchema.parse(JSON.parse(raw));
          // 凭据自动重置写入 {}。只清除旧授权，现有进程的设备 ID 继续复用。
          this.#account = profile
            ? accountSchema.parse(
                JSON.parse(await createSystemCredentialCipher({ filePath: path }).decrypt(profile)),
              )
            : { hostId: this.#account.hostId };
          this.#storageGuard = guard;
        });
        if (this.#issue === "storageUnavailable") this.#issue = undefined;
      } catch {
        // 解锁或后台重置后允许下次调用重新读取，失败不会写入新身份。
        this.#loadFlight = undefined;
        this.#issue = "storageUnavailable";
      }
      this.#publish();
      if (this.#status().phase === "connected" && !this.#account.catalog?.models.length) {
        // 启动时目录可能尚未成功写入。复用串行刷新而不阻塞设置页的首次读取。
        void this.#serialize(async () => {
          if (this.#state || !this.#account.grant || this.#account.catalog?.models.length) return;
          try {
            await this.#refreshModels();
          } catch (error) {
            this.#issue = this.#issueOf(error);
          }
          this.#publish();
        });
      }
    })());
  }

  #invalidateChangedStorage(error: unknown) {
    if ((error as NodeJS.ErrnoException | null)?.code !== "ZCODE_CREDENTIAL_STORE_CHANGED") return;
    this.#storageGuard = undefined;
    this.#loadFlight = undefined;
  }

  async #save(account: Account) {
    const filePath = this.options.getFilePath();
    try {
      if (!this.#storageGuard) throw new ChatGptPlanError("storageUnavailable");
      await this.#storageGuard(async () => {
        const profile = await createSystemCredentialCipher({ filePath }).encrypt(
          JSON.stringify(account),
        );
        await withCredentialFileMutation(filePath, () =>
          writeCredentialRecordLocked(filePath, { profile }),
        );
      });
      this.#account = account;
    } catch (error) {
      this.#invalidateChangedStorage(error);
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

  async #renewGrant(force = false) {
    const { registration, grant } = this.#account;
    if (!registration || !grant || !hasPlanScope(grant))
      throw new ChatGptPlanError("sessionExpired");
    if (!force && grant.expiresAt - Date.now() > REFRESH_BEFORE_EXPIRY_MS) return grant;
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
    const grant = await this.#renewGrant();
    let models;
    try {
      models = await listChatGptPlanModels(grant);
    } catch (error) {
      if (this.#issueOf(error) !== "sessionExpired") throw error;
      // 目录 401 只说明 access token 被拒绝。给仍可能有效的续期 token 一次机会。
      const renewed = await this.#renewGrant(true);
      try {
        models = await listChatGptPlanModels(renewed);
      } catch (retryError) {
        if (this.#issueOf(retryError) === "sessionExpired") await this.#clearGrant();
        throw retryError;
      }
    }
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
    this.#issue = models.length === 0 ? "noModels" : undefined;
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
