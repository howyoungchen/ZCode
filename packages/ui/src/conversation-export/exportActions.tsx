import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { ConversationRow } from "@zcode/shared/zcode-protocol-v4";
import { useAssistantCodeCommentFeatureEnabled } from "@/AssistantCodeCommentFeatureProvider.js";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu.js";
import { toast } from "@/components/ui/toast.js";
import { useOptionalPlatform, usePlatform } from "@/hooks/usePlatform.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { logger } from "@/logger.js";
import type { ConversationRowRenderContext } from "@/v4/conversationRowContext.js";
import type { ConversationTurnRenderUnitsPartition } from "@/v4/conversationTurnRenderUnits.js";
import type { ConversationTurnNavigatorHydrationResult } from "@/v4/conversationTurnNavigatorHelpers.js";
import {
  conversationExportKey,
  type ConversationExportFormat,
  type ConversationExportTarget,
} from "@/conversation-export/contract.js";
import { conversationMarkdown } from "@/conversation-export/markdown.js";
import { printConversation } from "@/conversation-export/printConversation.js";

interface ExportIntent {
  key: string;
  format: ConversationExportFormat;
  title: string;
}

// 标题栏和时间线分属不同 React 子树。只传递本窗口内的一次性意图，不在菜单保存消息或会话引用。
const commands = new EventTarget();

export function ConversationExportMenuItems(props: ConversationExportTarget & { title: string }) {
  const platform = usePlatform();
  const { intl } = useZCodeIntl();
  const pdf = Boolean(platform.showPrintDialog || (platform.printPageToPdf && platform.saveFile));
  if (!pdf && !platform.saveFile) return null;

  function item(format: ConversationExportFormat) {
    const label = format === "md" ? "Markdown" : "PDF";
    return (
      <DropdownMenuItem
        data-testid={`conversation-export-${format}`}
        onSelect={() => {
          const event = new CustomEvent<ExportIntent>("export", {
            cancelable: true,
            detail: {
              key: conversationExportKey(props),
              title:
                props.title.replace(/\s+/gu, " ").trim() ||
                intl.formatMessage({ id: "taskList.untitled" }),
              format,
            },
          });
          if (commands.dispatchEvent(event))
            toast(intl.formatMessage({ id: "browser.export.failed" }));
        }}
      >
        {intl.formatMessage({ id: "conversation.exportAs" }, { format: label })}
      </DropdownMenuItem>
    );
  }
  return (
    <>
      {pdf && item("pdf")}
      {platform.saveFile && item("md")}
      <DropdownMenuSeparator />
    </>
  );
}

function suggestedName({ title, format }: ExportIntent): string {
  const stem = Array.from(title, (c) =>
    c.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(c) ? "_" : c,
  )
    .slice(0, 56)
    .join("")
    .replace(/[. ]+$/u, "");
  const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(stem);
  return `${reserved ? "_" : ""}${stem || "ZCode"}.${format}`;
}

interface ExportRequest extends ExportIntent {
  signal: AbortSignal;
  hydrated: boolean;
}

interface ExportSource {
  enabled: boolean;
  sessionId: string;
  context: ConversationRowRenderContext;
  root: RefObject<HTMLElement | null>;
  units: ConversationTurnRenderUnitsPartition;
  headerRows?: readonly ConversationRow[];
  loadingOlder: boolean;
  canLoadOlder: boolean;
  onLoadAllOlder?: (purpose: "export") => Promise<ConversationTurnNavigatorHydrationResult>;
}

export function useConversationExport(source: ExportSource): boolean {
  const { enabled, context, sessionId, loadingOlder, canLoadOlder } = source;
  const platform = useOptionalPlatform();
  const { intl } = useZCodeIntl();
  const [request, setRequest] = useState<ExportRequest | null>(null);
  const started = useRef<ExportRequest | null>(null);
  const key = conversationExportKey({
    workspacePath: context.workspacePath,
    workspaceIdentity: context.workspaceIdentity,
    remoteSessionId: context.workspaceRemoteSessionId,
    sessionId,
  });
  useLayoutEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const receive = (event: Event) => {
      const intent = (event as CustomEvent<ExportIntent>).detail;
      if (event.defaultPrevented || intent.key !== key) return;
      event.preventDefault();
      setRequest((current) => current ?? { ...intent, signal: controller.signal, hydrated: false });
    };
    commands.addEventListener("export", receive);
    return () => {
      controller.abort();
      commands.removeEventListener("export", receive);
      setRequest(null);
    };
  }, [enabled, key, context.logEpoch]);

  const { root: rootRef, units, headerRows, onLoadAllOlder } = source;
  const codeCommentCardsEnabled = useAssistantCodeCommentFeatureEnabled();
  useEffect(() => {
    if (!request || request.signal.aborted || loadingOlder || started.current === request) return;
    // 补拉结束和父组件提交新 rows 不一定在同一帧。以同一次提交的历史起点、展示单元和 DOM 为准。
    if (request.hydrated && canLoadOlder) return;
    started.current = request;
    async function run(job: ExportRequest) {
      const { signal, format } = job;
      try {
        if (canLoadOlder) {
          const result = await onLoadAllOlder?.("export");
          if (signal.aborted) return;
          if (result?.status !== "hydrated" || result.logEpoch !== context.logEpoch) {
            throw new Error("history_unavailable");
          }
          // 补拉完成不等于 React 已提交。下一次提交从时间线取完整的 render units 和对应 DOM。
          setRequest({ ...job, hydrated: true });
          return;
        }
        const root = rootRef.current;
        if (!platform || !root) throw new Error("no_export_target");
        const data =
          format === "md"
            ? conversationMarkdown(job.title, units, context, headerRows, codeCommentCardsEnabled)
            : await printConversation(
                root,
                units.history.length + units.tail.length,
                platform,
                signal,
              );
        if (signal.aborted || !data) return;
        const saved = await platform.saveFile?.({ suggestedName: suggestedName(job), data });
        if (signal.aborted || saved?.canceled) return;
        if (!saved?.success) throw new Error(saved?.error ?? "save_failed");
        toast(
          intl.formatMessage({
            id: saved.path ? "fileActions.saved" : "fileActions.downloadStarted",
          }),
        );
      } catch (error) {
        if (!signal.aborted) {
          logger.warn("[conversation-export] 本地导出失败", {
            format,
            reason:
              error instanceof Error && /^[a-z_]+$/u.test(error.message)
                ? error.message
                : "unexpected",
          });
          toast(
            intl.formatMessage({
              id:
                error instanceof Error && error.message === "file_too_large"
                  ? "fileActions.saveAsTooLarge"
                  : "browser.export.failed",
            }),
          );
        }
      } finally {
        setRequest((current) => (current === job ? null : current));
      }
    }
    void run(request);
  }, [
    request,
    loadingOlder,
    canLoadOlder,
    context,
    units,
    headerRows,
    codeCommentCardsEnabled,
    onLoadAllOlder,
    rootRef,
    platform,
    intl,
  ]);
  return request?.format === "pdf" && !canLoadOlder && !loadingOlder;
}
