import type { ProviderSettingsView } from "@zcode/services";
import { ArrowLeftIcon, ChevronRightIcon, PlusIcon } from "lucide-react";
import { resolveProviderTemplateName } from "@zcode/provider";
import { OFFICIAL_PROVIDER_TEMPLATE_IDS, toZhOrEnLocale } from "@zcode/shared";
import { forkFeatures } from "@zcode/shared/fork-edition";
import type { ReactNode } from "react";
import {
  TID_MODEL_PROVIDER_TEMPLATE_BACK_BUTTON,
  TID_MODEL_PROVIDER_TEMPLATE_ITEM,
  TID_MODEL_PROVIDER_TEMPLATE_PICKER,
  testId,
} from "@zcode/shared/test-ids";
import { Button } from "@/components/ui/button.js";
import { ControlHintTooltip } from "@/ControlHintTooltip.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { logger } from "@/logger.js";
import { ProviderLogo } from "./ProviderLogo.js";
import { useProviderDetailFeedback } from "./ProviderDetailFeedback.js";

type ProviderTemplateCreate = (templateId: string) => Promise<void>;
type CustomProviderCreate = (label: string) => Promise<void>;

export function ProviderTemplatePicker({
  templates,
  onBack,
  onCreateFromTemplate,
  onCreateCustom,
  onSelectChatGptPlan,
  creating,
}: {
  templates: ProviderSettingsView["providerTemplates"];
  onBack: () => void;
  onCreateFromTemplate: ProviderTemplateCreate;
  onCreateCustom: CustomProviderCreate;
  onSelectChatGptPlan?: () => void;
  creating: boolean;
}) {
  const { intl, locale } = useZCodeIntl();
  const { dismissFeedback, showFeedback } = useProviderDetailFeedback();
  const customLabel = intl.formatMessage({ id: "settings.modelProvider.newProviderName" });
  const zhipuTemplates = OFFICIAL_PROVIDER_TEMPLATE_IDS.flatMap((id) =>
    templates.filter((template) => template.templateId === id),
  );
  const otherTemplates = templates.filter(
    (template) => !OFFICIAL_PROVIDER_TEMPLATE_IDS.includes(template.templateId),
  );
  // 通用版关闭的是账号入口。GLM 的手动 Key 模板仍走同一个 Personal Provider 创建流程。
  const groups = forkFeatures.officialAccount
    ? [
        { id: "zhipu", templates: zhipuTemplates },
        { id: "other", templates: otherTemplates },
      ]
    : [{ id: "other", templates: [...zhipuTemplates, ...otherTemplates] }];
  const createWithFeedback = async (create: () => Promise<void>) => {
    const feedbackKey = "provider-template-create";
    dismissFeedback(feedbackKey);
    try {
      await create();
    } catch (error) {
      // Template 创建失败过去只写日志，用户留在选择页却看不到任何结果。
      // 失败继续留在当前页，并复用详情栏底部反馈横幅提供同一次创建的重试入口。
      // 完整 Schema issues 只进入统一 UI 日志；横幅保持可读摘要，避免原始数组撑满详情区。
      logger.error("[ProviderTemplatePicker] 创建供应商失败", error);
      const retry = () => void createWithFeedback(create);
      showFeedback({
        key: feedbackKey,
        state: "failure",
        message: intl.formatMessage({ id: "settings.modelProvider.templateCreateFailed" }),
        actionLabel: intl.formatMessage({ id: "settings.modelProvider.templateCreateRetry" }),
        onAction: retry,
        dismissible: true,
      });
    }
  };
  return (
    <section className="space-y-5" data-testid={TID_MODEL_PROVIDER_TEMPLATE_PICKER}>
      <ProviderTemplatePickerHeader
        title={intl.formatMessage({ id: "settings.modelProvider.templatePickerTitle" })}
        backLabel={intl.formatMessage({ id: "settings.modelProvider.templatePickerBack" })}
        onBack={onBack}
      />

      <div className="space-y-6">
        {groups.map((group) => {
          const cards = group.templates.map((template) => (
            <ProviderTemplateCard
              key={template.templateId}
              label={resolveProviderTemplateName(
                template.templateId,
                template,
                // Provider 模板名只有中英两套。
                toZhOrEnLocale(locale),
              )}
              disabled={creating}
              testId={testId(TID_MODEL_PROVIDER_TEMPLATE_ITEM, template.templateId)}
              icon={<ProviderLogo logo={template.config.logo} className="size-8" />}
              onClick={() =>
                void createWithFeedback(() => onCreateFromTemplate(template.templateId))
              }
            />
          ));
          if (group.id === "other" && onSelectChatGptPlan) {
            const openAiIndex = group.templates.findIndex(
              (template) => template.templateId === "openai",
            );
            cards.splice(
              openAiIndex < 0 ? cards.length : openAiIndex + 1,
              0,
              <ProviderTemplateCard
                key="chatgpt-plan"
                label={intl.formatMessage({ id: "chatgptPlan.title" })}
                disabled={creating}
                testId={testId(TID_MODEL_PROVIDER_TEMPLATE_ITEM, "chatgpt-plan")}
                icon={<ProviderLogo logo={{ type: "builtin", key: "openai" }} className="size-8" />}
                onClick={onSelectChatGptPlan}
              />,
            );
          }
          return (
            <section key={group.id} data-provider-template-group={group.id} className="space-y-3">
              {forkFeatures.officialAccount ? (
                <h3 className="text-ui-base font-medium text-foreground-subtle">
                  {intl.formatMessage({ id: `settings.modelProvider.templateGroup.${group.id}` })}
                </h3>
              ) : null}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {group.id === "other" ? (
                  <ProviderTemplateCard
                    label={intl.formatMessage({
                      id: "settings.modelProvider.createCustomProvider",
                    })}
                    disabled={creating}
                    testId={testId(TID_MODEL_PROVIDER_TEMPLATE_ITEM, "custom")}
                    icon={
                      <span className="flex size-full items-center justify-center rounded-lg bg-hover">
                        <PlusIcon className="size-4" aria-hidden="true" />
                      </span>
                    }
                    onClick={() => void createWithFeedback(() => onCreateCustom(customLabel))}
                  />
                ) : null}
                {cards}
              </div>
            </section>
          );
        })}
      </div>
    </section>
  );
}

export function ProviderTemplatePickerHeader({
  title,
  backLabel,
  onBack,
}: {
  title: string;
  backLabel: string;
  onBack?: () => void;
}) {
  return (
    <div className="flex items-center gap-3">
      {onBack ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          data-testid={TID_MODEL_PROVIDER_TEMPLATE_BACK_BUTTON}
          aria-label={backLabel}
          onClick={onBack}
        >
          <ArrowLeftIcon className="size-4" aria-hidden="true" />
        </Button>
      ) : null}
      <h2 className="text-ui-lg font-semibold text-foreground">{title}</h2>
    </div>
  );
}

function ProviderTemplateCard({
  label,
  disabled,
  testId: cardTestId,
  icon,
  onClick,
}: {
  label: string;
  disabled: boolean;
  testId: string;
  icon: ReactNode;
  onClick: () => void;
}) {
  return (
    <ControlHintTooltip title={label}>
      <button
        type="button"
        data-testid={cardTestId}
        disabled={disabled}
        onClick={onClick}
        className="flex min-h-16 min-w-0 items-center gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-left transition-colors outline-none hover:border-border-hover hover:bg-hover focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:opacity-60"
      >
        <span className="flex size-9 shrink-0 items-center justify-center">{icon}</span>
        <span className="min-w-0 flex-1 break-words text-ui-base font-medium">{label}</span>
        <ChevronRightIcon className="size-4 shrink-0 text-foreground-subtlest" aria-hidden="true" />
      </button>
    </ControlHintTooltip>
  );
}
