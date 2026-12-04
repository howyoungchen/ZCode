import { useId, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import {
  TID_LOGIN_API_KEY_CONTINUE_BUTTON,
  TID_LOGIN_API_KEY_ERROR,
  TID_LOGIN_API_KEY_INPUT,
} from "@zcode/shared/test-ids";
import { Alert, AlertDescription } from "@/components/ui/alert.js";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.js";
import { useModelProviders } from "@/hooks/useModelProviders.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { logger } from "@/logger.js";
import type { GenericApiKeyFormProps } from "./contract.js";

const GENERIC_API_FORMATS = {
  "openai-chat-completions": "settings.modelProvider.apiFormat.chatCompletions",
  "openai-responses": "settings.modelProvider.apiFormat.responses",
  "anthropic-messages": "login.generic.anthropicFormat",
} as const;
type GenericApiFormat = keyof typeof GENERIC_API_FORMATS;
const INPUT_CLASS = "h-9 rounded-lg compact-web:text-mobile-input-safe";
const TECHNICAL_INPUT_CLASS = `${INPUT_CLASS} font-mono`;

export function GenericApiKeyForm({ onSaved, onOpenProviderSettings }: GenericApiKeyFormProps) {
  const { intl } = useZCodeIntl();
  const { createPersonalProvider } = useModelProviders({ workspacePath: "" });
  const [providerName, setProviderName] = useState("");
  const [apiFormat, setApiFormat] = useState<GenericApiFormat>("openai-chat-completions");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [modelId, setModelId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<"invalidUrl" | "saveFailed" | null>(null);
  const savingRef = useRef(false);
  const apiFormatLabelId = useId();
  const errorId = useId();
  const canSave = Boolean(providerName.trim() && baseUrl.trim() && modelId.trim() && apiKey.trim());

  const save = async () => {
    // 键盘和表单提交也必须检查所有必填字段，禁用按钮只能保护点击入口。
    if (!canSave || savingRef.current) return;
    let url: URL | undefined;
    try {
      url = new URL(baseUrl.trim());
    } catch {
      // 统一由表单显示本地化错误，兼容不支持 URL.parse 的浏览器。
    }
    if (
      !url ||
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username ||
      url.password
    ) {
      setError("invalidUrl");
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await createPersonalProvider({
        providerName: providerName.trim(),
        initialModelId: modelId.trim(),
        initialConfig: {
          api: { type: apiFormat, baseUrl: baseUrl.trim() },
          access: { type: "api-key", apiKey: apiKey.trim() },
        },
      });
      await onSaved();
    } catch (cause) {
      logger.warn("[ProviderSetup] 保存供应商失败", {
        name: cause instanceof Error ? cause.name : "unknown",
      });
      setError("saveFailed");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <form
      noValidate
      className="space-y-4"
      data-testid="generic-provider-setup"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h1 className="text-ui-xl font-semibold">{intl.formatMessage({ id: "login.title" })}</h1>
      <p className="text-ui-base text-foreground-subtle">
        {intl.formatMessage({ id: "login.generic.description" })}
      </p>
      <fieldset className="min-w-0 space-y-3" disabled={saving}>
        <label className="grid gap-1 text-ui-base">
          {intl.formatMessage({ id: "settings.modelProvider.name" })}
          <Input
            data-testid="generic-provider-name"
            className={INPUT_CLASS}
            value={providerName}
            onChange={(event) => setProviderName(event.target.value)}
            required
          />
        </label>
        <div className="grid gap-1 text-ui-base">
          <span id={apiFormatLabelId}>
            {intl.formatMessage({ id: "settings.modelProvider.apiFormat" })}
          </span>
          <Select
            value={apiFormat}
            onValueChange={(value: GenericApiFormat) => setApiFormat(value)}
            disabled={saving}
          >
            <SelectTrigger className="h-9 w-full rounded-lg" aria-labelledby={apiFormatLabelId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(GENERIC_API_FORMATS).map(([value, id]) => (
                <SelectItem key={value} value={value}>
                  {intl.formatMessage({ id })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <label className="grid gap-1 text-ui-base">
          {intl.formatMessage({ id: "settings.modelProvider.baseUrl" })}
          <Input
            data-testid="generic-provider-base-url"
            className={TECHNICAL_INPUT_CLASS}
            inputMode="url"
            placeholder="https://api.example.com/v1"
            aria-invalid={error === "invalidUrl"}
            aria-describedby={error === "invalidUrl" ? errorId : undefined}
            value={baseUrl}
            onChange={(event) => {
              setBaseUrl(event.target.value);
              if (error === "invalidUrl") setError(null);
            }}
            required
          />
        </label>
        <label className="grid gap-1 text-ui-base">
          {intl.formatMessage({ id: "settings.modelProvider.apiKey" })}
          <Input
            data-testid={TID_LOGIN_API_KEY_INPUT}
            className={TECHNICAL_INPUT_CLASS}
            type="password"
            autoComplete="off"
            placeholder="sk-…"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            required
          />
        </label>
        <label className="grid gap-1 text-ui-base">
          {intl.formatMessage({ id: "settings.modelProvider.modelId" })}
          <Input
            data-testid="generic-provider-model"
            className={TECHNICAL_INPUT_CLASS}
            placeholder="gpt-4.1"
            value={modelId}
            onChange={(event) => setModelId(event.target.value)}
            required
          />
        </label>
      </fieldset>
      {error ? (
        <Alert className="border-0 bg-destructive-surface">
          <AlertDescription
            id={errorId}
            className="text-destructive-surface-foreground"
            data-testid={TID_LOGIN_API_KEY_ERROR}
          >
            {intl.formatMessage({ id: `login.generic.${error}` })}
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          data-testid="generic-provider-open-settings"
          onClick={onOpenProviderSettings}
          disabled={saving}
        >
          {intl.formatMessage({ id: "login.generic.openSettings" })}
        </Button>
        <Button
          type="submit"
          data-testid={TID_LOGIN_API_KEY_CONTINUE_BUTTON}
          disabled={saving || !canSave}
        >
          {saving ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : null}
          {intl.formatMessage({ id: "login.apiKey.continue" })}
        </Button>
      </div>
    </form>
  );
}
