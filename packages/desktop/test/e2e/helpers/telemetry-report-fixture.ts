import type { IncomingMessage, ServerResponse } from "node:http";

export function createTelemetryReportFixture() {
  let reports = 0;
  return (req: IncomingMessage, res: ServerResponse) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    if (path === "/__e2e/marketing/telemetry") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(reports));
      return true;
    }
    if (path !== "/api/v1/event/report") return false;
    reports++;
    req.resume();
    res.writeHead(204);
    res.end();
    return true;
  };
}
