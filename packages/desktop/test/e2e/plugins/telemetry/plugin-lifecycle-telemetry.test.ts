import { captureOutboundReportRequests } from "#e2e/helpers/conversation-telemetry-parity-capture";
import { clearAppData } from "#e2e/helpers/desktop-app";
import {
  PLUGIN_LIFECYCLE_ID,
  addLifecycleMarketplaceThroughUi,
  clickPluginControl,
  createPluginLifecycleFixture,
  openPluginCard,
  openPluginSettings,
  requirePluginManualReview,
  waitUntilPluginOverview,
} from "#e2e/helpers/plugin-management-lifecycle";

describe("PLM-TEL-001 插件生命周期的外发遥测关闭", () => {
  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
  });
  it("插件安装成功时不发送产品遥测", async function () {
    this.timeout(180000);
    requirePluginManualReview();
    const fixture = await createPluginLifecycleFixture("1.0.0");
    await openPluginSettings();
    await addLifecycleMarketplaceThroughUi(fixture);
    await clickPluginControl("plugin-store-segment-personal");
    await openPluginCard(PLUGIN_LIFECYCLE_ID);
    const reportCount = await captureOutboundReportRequests();
    await clickPluginControl("plugin-store-install", { pluginId: PLUGIN_LIFECYCLE_ID });
    await waitUntilPluginOverview(
      (overview) => overview.installedPlugins.some((plugin) => plugin.id === PLUGIN_LIFECYCLE_ID),
      "plugin did not install",
      90000,
    );
    expect(await reportCount()).toBe(0);
  });
});
