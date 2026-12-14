import { useCallback, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import {
  CHATGPT_PLAN_CONNECTIONS_URL,
  CHATGPT_PLAN_TERMS_URL,
  CHATGPT_PLAN_USAGE_URL,
} from "@zcode/shared/chatgpt-plan";
import { CHATGPT_PLAN_PROVIDER_ID } from "@zcode/shared/local-llm-relay";
import type { ModelSelection } from "@zcode/shared/model-selection";
import type { ModelSelectionView } from "@zcode/provider";
import { thoughtLevelLabelId } from "@/chat-input-toolbar/thoughtLevelLabels.js";
import { Button } from "@/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.js";
import chatGptSignInLogo from "@/assets/provider-icons/chatgpt-sign-in-logo.svg";
import { usePlatform } from "@/hooks/usePlatform.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { ProviderTemplatePickerHeader } from "@/settings/model-provider-section/ProviderTemplatePicker.js";
import type { ChatGptPlanConnectionProps, ChatGptPlanSettingsState } from "./contract.js";
import { LocalLlmRelayToggle } from "./LocalLlmRelayToggle.js";

type ChatGptPlanProvider = ModelSelectionView["providers"][number];

function ChatGptPlanModelDefaults({
  configuredDefault,
  onSave,
  provider,
}: {
  configuredDefault?: ModelSelection;
  onSave: (selection: ModelSelection) => Promise<void>;
  provider: ChatGptPlanProvider;
}) {
  const { intl } = useZCodeIntl();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const savingRef = useRef(false);
  const saveSelection = useCallback(
    async (selection: ModelSelection) => {
      if (savingRef.current) return;
      savingRef.current = true;
      setSaving(true);
      setFailed(false);
      try {
        await onSave(selection);
      } catch {
        setFailed(true);
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [onSave],
  );
  const configuredModel = configuredDefault
    ? provider.models.find((model) => model.modelId === configuredDefault.modelId)
    : undefined;
  const reasoningValues = configuredModel
    ? configuredModel.config.optionSpecs.reasoningLevel.values
    : [];
  const configuredReasoningLevel = configuredDefault?.options?.reasoningLevel;

  const handleModelChange = useCallback(
    (modelId: string) => {
      if (modelId === configuredDefault?.modelId) return;
      const model = provider.models.find((candidate) => candidate.modelId === modelId);
      const reasoningLevel = model?.config.optionSpecs.reasoningLevel.values.at(-1);
      if (!model || !reasoningLevel) return;
      void saveSelection({
        providerId: provider.providerId,
        modelId: model.modelId,
        options: { reasoningLevel },
      });
    },
    [configuredDefault?.modelId, provider.models, provider.providerId, saveSelection],
  );

  const handleReasoningChange = useCallback(
    (reasoningLevel: string) => {
      if (!configuredDefault || reasoningLevel === configuredReasoningLevel) return;
      void saveSelection({
        providerId: provider.providerId,
        modelId: configuredDefault.modelId,
        options: { reasoningLevel },
      });
    },
    [configuredDefault, configuredReasoningLevel, provider.providerId, saveSelection],
  );

  return (
    <div className="mt-2 space-y-2" aria-busy={saving || undefined}>
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-ui-sm text-foreground-subtlest">
          {intl.formatMessage({ id: "chatgptPlan.defaultModelHint" })}
        </p>
        {saving ? (
          <LoaderCircle
            aria-hidden="true"
            className="size-3.5 shrink-0 animate-spin text-foreground-subtle"
          />
        ) : null}
      </div>
      <RadioGroup
        aria-label={intl.formatMessage({ id: "chatgptPlan.defaultModel" })}
        className="max-h-64 gap-0.5 overflow-y-auto rounded-lg border border-input-border bg-input p-1"
        disabled={saving}
        onValueChange={handleModelChange}
        value={configuredDefault?.modelId ?? ""}
      >
        {provider.models.map((model) => {
          const selected = configuredDefault?.modelId === model.modelId;
          return (
            <label
              key={model.modelId}
              className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-menu-hover"
            >
              <RadioGroupItem
                className="shrink-0"
                data-testid={`chatgpt-plan-default-model-${model.modelId}`}
                value={model.modelId}
              />
              <span className="min-w-0 flex-1 truncate text-ui-base text-foreground">
                {model.displayName ?? model.modelId}
              </span>
              {selected ? (
                <span className="shrink-0 rounded-md bg-tag px-1.5 py-0.5 text-ui-xs font-medium text-foreground-subtle">
                  {intl.formatMessage({ id: "chatgptPlan.defaultBadge" })}
                </span>
              ) : null}
            </label>
          );
        })}
      </RadioGroup>
      {configuredDefault && configuredModel && reasoningValues.length > 0 ? (
        <div className="flex items-center justify-between gap-3">
          <span className="text-ui-sm text-foreground-subtle">
            {intl.formatMessage({ id: "chatgptPlan.defaultReasoning" })}
          </span>
          <Select
            disabled={saving || reasoningValues.length < 2}
            onValueChange={handleReasoningChange}
            value={configuredReasoningLevel}
          >
            <SelectTrigger
              aria-label={intl.formatMessage({ id: "chatgptPlan.defaultReasoning" })}
              className="min-w-24"
              data-selected-reasoning={configuredReasoningLevel}
              data-testid="chatgpt-plan-default-reasoning"
              size="sm"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" position="popper">
              {reasoningValues.map((value) => {
                const labelId = thoughtLevelLabelId(value);
                return (
                  <SelectItem
                    key={value}
                    data-testid={`chatgpt-plan-default-reasoning-${value}`}
                    value={value}
                  >
                    {labelId ? intl.formatMessage({ id: labelId }) : value}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {failed ? (
        <p
          className="text-ui-sm text-destructive"
          data-testid="chatgpt-plan-default-error"
          role="alert"
        >
          {intl.formatMessage({ id: "chatgptPlan.saveDefaultFailed" })}
        </p>
      ) : null}
    </div>
  );
}

export function ChatGptPlanConnection({
  connection,
  modelSelectionView,
  onSaveDefaultModelSelection,
  onBack,
  onDisconnect,
}: ChatGptPlanConnectionProps) {
  const { intl } = useZCodeIntl();
  const { openExternal } = usePlatform();
  const { status, failed, pending, request } = connection;
  const busy = pending.size > 0;
  const connected = status?.phase === "connected";
  const connecting = status?.phase === "connecting";
  const disconnecting = status?.phase === "disconnecting";
  const issue = failed ? "unavailable" : status?.issue;
  const provider = status?.catalog?.providerId
    ? modelSelectionView?.providers.find(
        (candidate) => candidate.providerId === status.catalog?.providerId,
      )
    : undefined;
  const configuredDefault =
    provider && modelSelectionView?.configuredDefaultSelection?.providerId === provider.providerId
      ? modelSelectionView.configuredDefaultSelection
      : undefined;
  return (
    <section className="space-y-4" data-testid="chatgpt-plan-card">
      <ProviderTemplatePickerHeader
        title={intl.formatMessage({ id: "chatgptPlan.title" })}
        backLabel={intl.formatMessage({ id: "common.back" })}
        onBack={onBack}
      />
      {connected ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 break-all text-ui-base text-foreground-subtle">
            {status.email ?? intl.formatMessage({ id: "chatgptPlan.connected" })}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => openExternal(CHATGPT_PLAN_USAGE_URL)}
            >
              {intl.formatMessage({ id: "chatgptPlan.manageUsage" })}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void request("refresh")}
            >
              {intl.formatMessage({ id: "chatgptPlan.refresh" })}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="chatgpt-plan-disconnect"
              disabled={busy}
              onClick={onDisconnect}
            >
              {intl.formatMessage({ id: "chatgptPlan.disconnect" })}
            </Button>
          </div>
        </div>
      ) : connecting ? (
        <div className="flex flex-wrap items-center gap-3">
          <p role="status" className="text-ui-base text-foreground-subtle">
            {intl.formatMessage({ id: "chatgptPlan.waiting" })}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="chatgpt-plan-cancel"
            disabled={pending.has("cancel")}
            onClick={() => void request("cancel")}
          >
            {intl.formatMessage({ id: "common.cancel" })}
          </Button>
        </div>
      ) : disconnecting || (!status && !failed) ? (
        <p role="status" className="text-ui-base text-foreground-subtle">
          {intl.formatMessage({ id: "common.loading" })}
        </p>
      ) : !status ? (
        <Button type="button" variant="outline" size="sm" onClick={() => void request("read")}>
          {intl.formatMessage({ id: "common.retry" })}
        </Button>
      ) : (
        <>
          <p className="max-w-prose text-ui-base text-foreground-subtle">
            {intl.formatMessage({ id: "chatgptPlan.privacy" })}{" "}
            <button
              type="button"
              className="cursor-pointer rounded-sm text-icon-blue underline focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => openExternal(CHATGPT_PLAN_TERMS_URL)}
            >
              {intl.formatMessage({ id: "chatgptPlan.terms" })}
            </button>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="lg"
              className="border border-chatgpt-sign-in-border bg-chatgpt-sign-in text-chatgpt-sign-in-foreground hover:bg-chatgpt-sign-in-hover"
              data-oai-siwc-button=""
              data-testid="chatgpt-plan-connect"
              disabled={busy}
              onClick={() => void request("connect")}
            >
              <img src={chatGptSignInLogo} alt="" className="size-4" />
              {intl.formatMessage({ id: "chatgptPlan.connect" })}
            </Button>
            {status?.hasRegistration ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                data-oai-siwc-button=""
                disabled={busy}
                onClick={() => void request("connectNew")}
              >
                {intl.formatMessage({ id: "chatgptPlan.anotherAccount" })}
              </Button>
            ) : null}
            {status?.hasSession ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={onDisconnect}
              >
                {intl.formatMessage({ id: "chatgptPlan.disconnect" })}
              </Button>
            ) : null}
          </div>
        </>
      )}
      {issue ? (
        <p
          role="alert"
          className="rounded-lg bg-destructive-surface px-3 py-2 text-ui-base text-destructive-surface-foreground"
        >
          {intl.formatMessage({ id: `chatgptPlan.issue.${issue}` })}
          {issue === "revocationUnconfirmed" || issue === "storageUnavailable" ? (
            <>
              {" "}
              <button
                type="button"
                className="cursor-pointer rounded-sm font-medium underline focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => openExternal(CHATGPT_PLAN_CONNECTIONS_URL)}
              >
                {intl.formatMessage({ id: "chatgptPlan.manageConnection" })}
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      {status?.catalog?.models.length ? (
        <details className="text-ui-sm text-foreground-subtle">
          <summary className="cursor-pointer" data-testid="chatgpt-plan-models">
            {intl.formatMessage(
              { id: "chatgptPlan.availableModels" },
              { count: status.catalog.models.length },
            )}
          </summary>
          {provider && provider.models.length > 0 && onSaveDefaultModelSelection ? (
            <ChatGptPlanModelDefaults
              key={provider.providerId}
              configuredDefault={configuredDefault}
              onSave={onSaveDefaultModelSelection}
              provider={provider}
            />
          ) : (
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
              {status.catalog.models.map((model) => (
                <li key={model.id}>{model.name}</li>
              ))}
            </ul>
          )}
        </details>
      ) : null}
      <LocalLlmRelayToggle providerId={CHATGPT_PLAN_PROVIDER_ID} />
    </section>
  );
}

export function ChatGptPlanWelcome({ connection }: { connection: ChatGptPlanSettingsState }) {
  const { intl } = useZCodeIntl();
  const { openExternal } = usePlatform();
  const { status, request, pending } = connection;
  // 供应商设置持有确认状态。关闭添加或管理详情不会卸载确认弹窗。
  return (
    <Dialog
      open={status?.welcomePending === true}
      onOpenChange={(open) => {
        if (!open) void request("acknowledgeWelcome");
      }}
    >
      {/* 通用弹窗默认随视口拉宽，简短的套餐说明需要限制内容宽度。 */}
      <DialogContent className="sm:max-w-md">
        <DialogHeader className="pr-8">
          <DialogTitle>{intl.formatMessage({ id: "chatgptPlan.welcomeTitle" })}</DialogTitle>
          <DialogDescription>
            {intl.formatMessage({ id: "chatgptPlan.welcomeDescription" })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={() => openExternal(CHATGPT_PLAN_USAGE_URL)}
          >
            {intl.formatMessage({ id: "chatgptPlan.manageUsage" })}
          </Button>
          <Button
            type="button"
            data-testid="chatgpt-plan-acknowledge"
            disabled={pending.size > 0}
            onClick={() => void request("acknowledgeWelcome")}
          >
            {intl.formatMessage({ id: "chatgptPlan.welcomeAcknowledge" })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
