import type { ConversationRow, UserInputRow } from "@zcode/shared/zcode-protocol-v4";
import { projectAssistantCodeComments } from "@/lib/assistantCodeComment.js";
import { extractPlanToolCallContent } from "@/lib/planToolCall.js";
import { projectUserInput } from "@/v4/ConversationUserInputEpilogue.js";
import type { ConversationTurnRenderUnitsPartition } from "@/v4/conversationTurnRenderUnits.js";

type ConversationWorkspace = Parameters<typeof projectUserInput>[2];

function userText(row: UserInputRow, workspace: ConversationWorkspace): string {
  const { visibleContent } = projectUserInput(row.text, row.epilogueStart, workspace);
  const attachments = row.attachments
    ?.map(({ fileName }) => `- ${fileName.replace(/[\r\n]/g, " ")}`)
    .join("\n");
  return [visibleContent, attachments].filter(Boolean).join("\n\n");
}

export function conversationMarkdown(
  title: string,
  units: ConversationTurnRenderUnitsPartition,
  workspace: ConversationWorkspace,
  headerRows: readonly ConversationRow[] | undefined,
  codeCommentCardsEnabled: boolean,
): ArrayBuffer {
  const parts = [`# ${title}`];
  function appendRows(rows: readonly ConversationRow[], projectComments: boolean) {
    // 同轮引导可能穿插在多个回答段之间，按展示顺序逐条收集，不能先拼整轮用户输入。
    let lastRole: string | undefined;
    const included = new Set(
      rows.flatMap((row) => (row.kind === "assistantText" ? [row.text] : [])),
    );
    for (const row of rows) {
      let role: string;
      let text: string;
      if (row.kind === "userInput" && row.origin === "realUser") {
        role = "User";
        text = userText(row, workspace);
      } else if (row.kind === "assistantText") {
        role = "Assistant";
        text = projectComments
          ? projectAssistantCodeComments(row.text, { streaming: row.state === "streaming" })
              .visibleText
          : row.text;
      } else if (row.kind === "toolCall" && row.toolName === "ExitPlanMode") {
        // 只取计划卡片的 Markdown，不转储工具调用或把同一份回答重复写出。
        const { markdown } = extractPlanToolCallContent(
          { input: row.input, inputText: row.inputText },
          workspace.workspacePath,
        );
        if (!markdown || included.has(markdown)) continue;
        included.add(markdown);
        role = "Assistant";
        text = markdown;
      } else {
        continue;
      }
      if (!text.trim()) continue;
      if (role !== lastRole || role === "User") parts.push(`## ${role}`);
      parts.push(text);
      lastRole = role;
    }
  }
  if (headerRows) appendRows(headerRows, false);
  for (const unit of [...units.history, ...units.tail]) {
    const state = unit.latestAssistantTextRow?.state;
    appendRows(
      unit.renderRows,
      codeCommentCardsEnabled &&
        (unit.isRunning || state === "complete" || state === "interrupted"),
    );
  }
  if (parts.length === 1) throw new Error("empty_conversation");
  return new TextEncoder().encode(`${parts.join("\n\n")}\n`).buffer;
}
