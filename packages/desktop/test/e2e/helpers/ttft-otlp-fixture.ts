import { once } from "node:events";
import { createServer } from "node:http";

/** 启动前注入旧 OTLP 配置，并在隔离端口计数真实请求。 */
export async function prepareTtftOtlpFixture(
  specs: string[],
): Promise<(() => Promise<void>) | null> {
  if (
    !specs.some((spec) => /conversation-session-ttft-(stages|diagnostics)\.test\.ts$/.test(spec))
  ) {
    return null;
  }
  let requestCount = 0;
  const server = createServer((request, response) => {
    if (request.method === "GET" && request.url === "/request-count") {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(requestCount));
      return;
    }
    requestCount++;
    request.resume();
    response.writeHead(204).end();
  });
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("隔离 OTLP 接收器未绑定端口");
  const endpoint = `http://127.0.0.1:${address.port}`;
  const patch = {
    ZCODE_LOCAL_TTFT_ENABLED: "1",
    OTEL_EXPORTER_OTLP_ENDPOINT: endpoint,
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: `${endpoint}/v1/traces`,
    OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `${endpoint}/v1/metrics`,
    OTEL_EXPORTER_OTLP_HEADERS: "",
    OTEL_EXPORTER_OTLP_TRACES_HEADERS: "",
    OTEL_EXPORTER_OTLP_METRICS_HEADERS: "",
  };
  const previous = Object.fromEntries(Object.keys(patch).map((key) => [key, process.env[key]]));
  Object.assign(process.env, patch);
  return async () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  };
}

export async function readTtftOtlpRequestCount(): Promise<number> {
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!endpoint) throw new Error("TTFT worker 未启动隔离 OTLP 接收器");
  const response = await fetch(`${endpoint}/request-count`);
  if (!response.ok) throw new Error(`OTLP receiver HTTP ${response.status}`);
  return response.json() as Promise<number>;
}
