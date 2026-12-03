/** 捕获旧产品上报出口的尝试，业务请求继续使用 Electron 的网络实现。 */
export async function captureOutboundReportRequests(): Promise<() => Promise<number>> {
  await browser.electron.execute((electron) => {
    type Counter = { count: number };
    const host = globalThis as typeof globalThis & { __zcodeOutboundReportsE2E?: Counter };
    if (host.__zcodeOutboundReportsE2E) {
      host.__zcodeOutboundReportsE2E.count = 0;
      return;
    }
    const counter = { count: 0 };
    host.__zcodeOutboundReportsE2E = counter;
    const net = electron.net as unknown as { fetch: typeof fetch };
    const originalFetch = net.fetch.bind(net);
    net.fetch = (input, init) => {
      const url = typeof input === "string" || input instanceof URL ? String(input) : input.url;
      if (!url.includes("/event/report")) return originalFetch(input, init);
      counter.count++;
      return Promise.resolve(new Response(null, { status: 204 }));
    };
  });
  return () =>
    browser.electron.execute(() => {
      const counter = (
        globalThis as typeof globalThis & { __zcodeOutboundReportsE2E?: { count: number } }
      ).__zcodeOutboundReportsE2E;
      if (!counter) throw new Error("产品遥测请求计数器未安装");
      return counter.count;
    });
}
