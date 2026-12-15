import type { IPlatformService } from "@zcode/shared";

const printCss = `
@page { size: A4; margin: 12mm; }
[data-conversation-print] {
  container: conversation / inline-size;
  --v4-message-inline-padding: 0px;
  overflow-wrap: anywhere;
}
[data-conversation-print] * {
  animation: none !important;
  transition: none !important;
  content-visibility: visible !important;
}
[data-conversation-print] [data-markdown-table-frame] > :first-child,
[data-conversation-print] table {
  width: 100% !important;
  max-width: 100% !important;
  transform: none !important;
}
[data-conversation-print] :is(th, td) { white-space: normal; overflow-wrap: anywhere; }
[data-conversation-print] :is(h1, h2, h3, h4) { break-after: avoid; }
[data-conversation-print] :is(img, tr, [data-v4-user-input-bubble]) { break-inside: avoid; }
[data-conversation-print] pre { white-space: pre-wrap; overflow-wrap: anywhere; }
[data-conversation-print] :is(.overflow-auto, .overflow-x-auto, .overflow-y-auto, [data-language]) {
  max-height: none !important;
  overflow: visible !important;
}
@media screen {
  [data-conversation-print] {
    position: fixed; top: 0; left: -10000px; width: 186mm;
    height: 0; overflow: hidden; pointer-events: none;
  }
}
@media print {
  html, body {
    height: auto !important;
    overflow: visible !important;
    background: var(--color-background) !important;
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  body > :not([data-conversation-print]) { display: none !important; }
}
`;

// cloneNode 不会复制代码和 Diff 的 Shadow DOM，也不会复制 canvas 的像素。
function copyTurn(source: HTMLElement): HTMLElement {
  const copy = source.cloneNode(true) as HTMLElement;
  const viewers = source.querySelectorAll("diffs-container");
  copy.querySelectorAll("diffs-container").forEach((element, index) => {
    const original = viewers[index]?.shadowRoot;
    if (!original) return;
    const shadow = element.shadowRoot ?? element.attachShadow({ mode: "open" });
    shadow.adoptedStyleSheets = original.adoptedStyleSheets;
    shadow.replaceChildren(...Array.from(original.childNodes, (node) => node.cloneNode(true)));
    shadow.querySelector("[data-overflow]")?.setAttribute("data-overflow", "wrap");
    // 代码滚动层的 contain: content 会让 Chromium 按未分页的高度裁掉末行。只解除打印副本的裁剪。
    shadow.querySelectorAll<HTMLElement>("[data-code]").forEach((code) => {
      code.style.setProperty("overflow", "visible", "important");
      code.style.setProperty("contain", "none", "important");
    });
  });
  const canvases = source.querySelectorAll("canvas");
  copy.querySelectorAll("canvas").forEach((canvas, index) => {
    const original = canvases[index];
    if (original?.width && original.height) canvas.getContext("2d")?.drawImage(original, 0, 0);
  });
  // 打印副本不重新启动插件、嵌入页面或媒体，也不带出操作栏。
  copy
    .querySelectorAll(
      [
        "iframe",
        "webview",
        "script",
        "object",
        "embed",
        "audio",
        "video",
        "textarea",
        "input",
        "[data-message-actions]",
        "[data-language] button",
        "[data-markdown-table-toolbar]",
        "[data-markdown-table-virtual-scroll-visible]",
        "[data-markdown-table-edge-shadow]",
        "[data-zcode-chat-loading-slot]",
        "[data-markdown-image-state=loading]",
        "[data-highspeed-output-share]",
      ].join(","),
    )
    .forEach((element) => element.remove());
  copy.querySelectorAll("img").forEach((image) => {
    image.loading = "eager";
    if (image.hasAttribute("data-markdown-image")) image.classList.remove("invisible");
  });
  return copy;
}

// 历史轮次刚挂载时本地图片和用户附件还没有 img。等原组件提交预览或失败态，不能只解码副本。
async function waitForPreviews(layer: HTMLElement, signal: AbortSignal) {
  const pending = '[data-markdown-local-image="loading"], [data-v4-image-loading]';
  if (!layer.querySelector(pending)) return;
  await new Promise<void>((resolve) => {
    const observer = new MutationObserver(() => {
      if (!layer.querySelector(pending)) finish();
    });
    function finish() {
      observer.disconnect();
      signal.removeEventListener("abort", finish);
      resolve();
    }
    signal.addEventListener("abort", finish);
    observer.observe(layer, {
      childList: true,
      subtree: true,
      attributeFilter: ["data-markdown-local-image", "data-v4-image-loading"],
    });
  });
}

export async function printConversation(
  root: HTMLElement,
  turnCount: number,
  platform: IPlatformService,
  signal: AbortSignal,
): Promise<ArrayBuffer | undefined> {
  const doc = root.ownerDocument;
  const layer = root.querySelector<HTMLElement>("[data-v4-timeline-message-layer]");
  if (!layer) throw new Error("incomplete_conversation");
  await waitForPreviews(layer, signal);
  if (signal.aborted) return;
  const header = layer.querySelector<HTMLElement>(":scope > [data-v4-timeline-header-slot]");
  const turns = layer.querySelectorAll<HTMLElement>(
    ":scope > [data-v4-timeline-virtual-history] > [data-v4-turn-unit] > [data-turn-key], :scope > [data-v4-live-tail] > [data-turn-key]",
  );
  if ((!header && !turns.length) || turns.length !== turnCount)
    throw new Error("incomplete_conversation");
  if (doc.querySelector("[data-conversation-print]")) throw new Error("print_in_progress");

  // 独立静态副本：打印时不改原列表的绝对定位、滚动锚点和卡片开关。只取消息区，不含 dock 和待发送引导。
  const host = doc.createElement("div");
  host.dataset.conversationPrint = "";
  host.className = "bg-background text-foreground text-ui-base";
  host.inert = true;
  const style = doc.createElement("style");
  style.textContent = printCss;
  if (header) host.append(copyTurn(header));
  for (const turn of turns) host.append(copyTurn(turn));
  // 资源解码可能一直未结束。切换会话必须立即释放当前打印版，避免阻塞下一次导出。
  const canceled = Promise.withResolvers<void>();
  const cancel = () => canceled.resolve();
  signal.addEventListener("abort", cancel);
  try {
    doc.head.append(style);
    doc.body.append(host);
    const images = Array.from(host.querySelectorAll("img"), (image) =>
      image.decode().catch(() => undefined),
    );
    await Promise.race([Promise.all([...images, doc.fonts.ready]), canceled.promise]);
    if (signal.aborted) return;
    if (platform.printPageToPdf) {
      const result = await platform.printPageToPdf();
      if (!result.success || !result.data) throw new Error(result.error ?? "print_failed");
      return result.data;
    }
    if (!platform.showPrintDialog) throw new Error("print_unavailable");
    await platform.showPrintDialog(signal);
  } finally {
    signal.removeEventListener("abort", cancel);
    host.remove();
    style.remove();
  }
}
