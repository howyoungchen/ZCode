import assert from "node:assert/strict";
import { test } from "node:test";

export function registerConversationExportCases(getContext) {
  test("conversation export waits for history images and print completion, cancels on switch", async () => {
    const { browser, origin } = getContext();
    const page = await browser.newPage({
      viewport: { width: 390, height: 800 },
      isMobile: true,
      hasTouch: true,
    });
    try {
      await page.goto(`${origin}fixture?export&mobile=true`);
      const start = async (format) => {
        await page.getByRole("button", { name: "Export", exact: true }).click();
        await page.getByTestId(`conversation-export-${format}`).click();
      };
      const host = page.locator("[data-conversation-print]");
      await start("pdf");
      await page.locator('[data-markdown-local-image="loading"]').first().waitFor();
      assert.equal(await page.locator("[data-print-count]").getAttribute("data-print-count"), "0");
      await page.evaluate(() => window.dispatchEvent(new Event("image-ready")));
      await page.locator('[data-print-count="1"]').waitFor();
      assert.equal(
        await host.locator("img[data-markdown-image]").evaluate((img) => img.naturalWidth),
        1,
      );
      assert.equal(
        await host.locator("[data-message-actions], [data-markdown-local-image]").count(),
        0,
      );
      await start("pdf");
      assert.equal(await page.locator("[data-print-count]").getAttribute("data-print-count"), "1");
      const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const data = await page.pdf({ printBackground: true, preferCSSPageSize: true });
      const pdf = await getDocument({ data: new Uint8Array(data), useSystemFonts: true }).promise;
      try {
        const lines = [];
        for (let i = 1; i <= pdf.numPages; i++) {
          const text = await (await pdf.getPage(i)).getTextContent();
          const content = text.items.map((item) => item.str).join("");
          lines.push(...Array.from(content.matchAll(/long(\d+)/g), (match) => Number(match[1])));
          assert.doesNotMatch(content, /Switch|hidden/);
        }
        assert.deepEqual(
          lines,
          Array.from({ length: 180 }, (_, index) => index),
        );
      } finally {
        await pdf.destroy();
      }
      await host.waitFor({ state: "detached" });
      await start("md");
      const md = await page.getByTestId("export-markdown").textContent();
      assert.match(md, /## User\n\nImported question\n\n## Assistant\n\nImported reply\n\n## User/);
      assert.equal(md.match(/Visible plan/g)?.length, 1);
      assert.doesNotMatch(md, /private|hidden/i);
      await page.evaluate(() => {
        HTMLImageElement.prototype.decode = () => new Promise(() => {});
      });
      await start("pdf");
      await host.waitFor({ state: "attached" });
      await page.getByRole("button", { name: "Switch" }).click();
      await host.waitFor({ state: "detached" });
      await start("md");
      await page
        .getByTestId("export-markdown")
        .filter({ hasText: "Next session" })
        .waitFor({ state: "attached" });
      const next = await page.getByTestId("export-markdown").textContent();
      assert.match(next, /Next session/);
      assert.doesNotMatch(next, /Imported|Visible plan/);
    } finally {
      await page.close();
    }
  });
}
