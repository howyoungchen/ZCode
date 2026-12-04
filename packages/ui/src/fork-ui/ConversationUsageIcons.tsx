import { useEffect, useId, useState } from "react";
import { DatabaseIcon, GaugeIcon } from "lucide-react";
import type { ConversationStatistics } from "@zcode/shared";
import {
  TID_CHAT_CONVERSATION_STATS_TRIGGER,
  TID_CHAT_CONVERSATION_TOKEN_USAGE_TRIGGER,
  testId,
} from "@zcode/shared/test-ids";
import { Button } from "@/components/ui/button.js";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card.js";
import { useConversationStatistics } from "@/hooks/useUsageStats.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { workDurationUnitSeparator } from "@/lib/workDuration.js";
import { useOptionalTabStore } from "@/store/TabStoreProvider.js";
import { isSettingsTab } from "@/store/tabStore.js";
import { formatConversationWorkDuration } from "@/v4/conversationWorkDuration.js";
import type { ConversationUsageIconsProps } from "./contract.js";

const conversationUsageCards = [
  {
    kind: "statistics",
    testId: TID_CHAT_CONVERSATION_STATS_TRIGGER,
    title: "chat.conversationUsage.statistics",
    icon: GaugeIcon,
  },
  {
    kind: "tokens",
    testId: TID_CHAT_CONVERSATION_TOKEN_USAGE_TRIGGER,
    title: "chat.conversationUsage.tokens",
    icon: DatabaseIcon,
  },
] as const;
type ConversationUsageCardKind = (typeof conversationUsageCards)[number]["kind"];

function ConversationUsageDetails({
  kind,
  title,
  data,
}: {
  kind: ConversationUsageCardKind;
  title: string;
  data: ConversationStatistics | null | undefined;
}) {
  const { intl, locale } = useZCodeIntl();
  const formatTokens = (value?: number) =>
    value === undefined
      ? "—"
      : intl.formatMessage(
          { id: "chat.conversationUsage.tokenCount" },
          { count: value.toLocaleString(locale) },
        );
  const formatDuration = (ms: number | null | undefined) => {
    if (ms == null) return "—";
    if (ms >= 60_000) return formatConversationWorkDuration(ms, intl, locale);
    const seconds = (ms / 1000).toLocaleString(locale, { maximumFractionDigits: 1 });
    return `${seconds}${workDurationUnitSeparator(locale)}${intl.formatMessage({ id: "chat.history.duration.second" })}`;
  };
  const cacheHitRate = data?.cacheHitRate;
  const tps = data?.outputTokensPerSecond;
  const summary =
    kind === "statistics"
      ? data &&
        intl.formatMessage(
          { id: "chat.conversationUsage.turnsAndSteps" },
          {
            turns: data.turnCount.toLocaleString(locale),
            steps: data.stepCount.toLocaleString(locale),
          },
        )
      : formatTokens(data?.totalTokens);
  const rows =
    kind === "statistics"
      ? [
          ["modelTime", formatDuration(data?.modelDurationMs)],
          ["toolTime", formatDuration(data?.toolDurationMs)],
          ["ttft", formatDuration(data?.averageTtftMs)],
          [
            "tps",
            tps == null
              ? "—"
              : intl.formatMessage(
                  { id: "chat.conversationUsage.tokenRate" },
                  { count: tps.toLocaleString(locale, { maximumFractionDigits: 0 }) },
                ),
          ],
        ]
      : [
          [
            "cacheHit",
            cacheHitRate == null ? "—" : cacheHitRate.toLocaleString(locale, { style: "percent" }),
          ],
          ["uncachedInput", formatTokens(data?.uncachedInputTokens)],
          ["cacheRead", formatTokens(data?.cacheReadTokens)],
          ["output", formatTokens(data?.outputTokens)],
        ];
  return (
    <>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-ui-base font-medium">{title}</span>
        {data !== undefined ? (
          <span className="shrink-0 text-right text-ui-sm text-foreground-subtle tabular-nums">
            {summary ?? "—"}
          </span>
        ) : null}
      </div>
      {data === undefined ? (
        <div role="status" className="mt-2 text-ui-sm text-foreground-subtle">
          {intl.formatMessage({ id: "common.loading" })}
        </div>
      ) : (
        <dl className="mt-2 space-y-1.5 border-t border-border pt-2 text-ui-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3">
              <dt className="text-foreground-subtle">
                {intl.formatMessage({ id: `chat.conversationUsage.${label}` })}
              </dt>
              <dd className="shrink-0 text-right tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}

export function ConversationUsageIcons({ target, blocked }: ConversationUsageIconsProps) {
  const { intl } = useZCodeIntl();
  const id = useId();
  const [active, setActive] = useState<ConversationUsageCardKind | null>(null);
  const settingsVisible = useOptionalTabStore((state) =>
    state.tabs.some((tab) => tab.id === state.activeTabId && isSettingsTab(tab)),
  );
  const available = !blocked && !settingsVisible;
  const openCard = available ? active : null;
  const data = useConversationStatistics(target, openCard !== null);

  useEffect(() => {
    if (!available) setActive(null);
  }, [available]);

  useEffect(() => {
    if (!openCard) return;
    const closeOnOutsideTouch = (event: PointerEvent) => {
      const target = event.target;
      if (
        event.pointerType === "touch" &&
        target instanceof Element &&
        !target.closest("[data-conversation-usage-trigger]") &&
        !document.getElementById(`${id}-${openCard}`)?.contains(target)
      )
        setActive(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setActive(null);
    };
    // 触摸没有 hover leave。面板由同一个 open state 在外部触摸时关闭。
    document.addEventListener("pointerdown", closeOnOutsideTouch, true);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideTouch, true);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [id, openCard]);

  return conversationUsageCards.map(({ kind, testId: triggerId, title, icon: Icon }) => {
    const open = openCard === kind;
    const label = intl.formatMessage({ id: title });
    const contentId = `${id}-${kind}`;
    const setOpen = (nextOpen: boolean) => {
      setActive((current) => (nextOpen && available ? kind : current === kind ? null : current));
    };
    return (
      <HoverCard key={kind} open={open} onOpenChange={setOpen} openDelay={180} closeDelay={120}>
        <HoverCardTrigger asChild>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className="shrink-0 text-foreground-subtle"
            aria-label={label}
            aria-expanded={open}
            aria-controls={open ? contentId : undefined}
            data-testid={triggerId}
            data-conversation-usage-trigger=""
            onPointerDown={(event) => {
              // HoverCard 忽略触摸悬停，并阻止 touchstart 后的 click。
              if (event.pointerType === "touch") setOpen(!open);
            }}
            onFocus={(event) => {
              // 键盘焦点停在触发器，Enter/Space 再按原生按钮语义开合。
              event.preventDefault();
            }}
            onClick={() => setOpen(!open)}
          >
            <Icon className="size-3.5" aria-hidden />
          </Button>
        </HoverCardTrigger>
        <HoverCardContent
          id={contentId}
          side="top"
          data-testid={testId(triggerId, "card")}
          className="w-72 max-w-[calc(100vw-1.5rem)]"
        >
          <ConversationUsageDetails kind={kind} title={label} data={data} />
        </HoverCardContent>
      </HoverCard>
    );
  });
}
