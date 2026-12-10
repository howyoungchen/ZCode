import { withCredentialFault } from "#e2e/helpers/credential-fault";
import { readFile } from "node:fs/promises";
import { ModelConfigRules, ProviderConfigMap } from "@zcode/provider";
import { NodePersonalProviderConfigRepository } from "@zcode/provider-node";
import { parseRemoteWorkspaceIdentity } from "@zcode/shared";
import { atomicWritePrivateTextFile } from "@zcode/shared/node";
import { clearAppData, getE2EAppDataPaths, waitForWorkspaceApp } from "#e2e/helpers/desktop-app";
import { prepareV4ConversationE2E } from "#e2e/helpers/v4-conversation";
import {
  clickLastEnabledSSHDialogButton,
  fillSSHPasswordSettings,
  openSSHRemoteDialog,
  readHostProcesses,
  readRemoteTabSnapshot,
  readSSHRuntimeConfig,
  selectSSHRemoteDirectory,
  waitForRemoteTab,
  waitForSSHDirectoryStep,
  waitForSSHError,
  SSH_WORKSPACE_READY_TIMEOUT_MS,
} from "#e2e/helpers/ssh-remote-p0";

const CASE_MARKER = "SSH_PROVISIONING_FAILURE";

describe(CASE_MARKER, () => {
  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
  });

  it("SSH-P0-CONN-08 Personal 读取失败保留安全诊断，旧登录态和失效默认不阻断重试", async function () {
    this.timeout(20 * 60_000);
    const config = readSSHRuntimeConfig(CASE_MARKER);
    const workspacePath = config.workspacePaths[0];
    await prepareV4ConversationE2E({ skipProvider: true });
    const hosts = await readHostProcesses();
    const paths = getE2EAppDataPaths();
    const invalidCredential = "enc:v1:E2E_INVALID_PROVISIONING_CREDENTIAL";
    const defaultModelSelection = {
      providerId: "e2e-removed-provider",
      modelId: "e2e-removed-model",
    };
    const personal = new NodePersonalProviderConfigRepository({
      filePath: paths.configFile,
      pollingIntervalMs: false,
    });
    try {
      // 启动时使用共享回放模型打开工作区，首连时的 Personal 配置只保留失效默认。
      await personal.update(() => ({
        providers: ProviderConfigMap.empty(),
        models: ModelConfigRules.empty(),
        defaultModelSelection,
      }));
      const validPersonalConfig = await readFile(paths.configFile, "utf8");
      await withCredentialFault(
        paths.credentialsFile,
        "oauth:bigmodel:refresh_token",
        invalidCredential,
        async () => {
          await atomicWritePrivateTextFile(paths.configFile, "{");
          try {
            await openSSHRemoteDialog(CASE_MARKER);
            await fillSSHPasswordSettings(config);
            await clickLastEnabledSSHDialogButton(CASE_MARKER);
            await expect(waitForSSHDirectoryStep(CASE_MARKER)).rejects.toThrow("SSH 连接失败");
            expect(await waitForSSHError(CASE_MARKER)).toMatch(/连接失败|Connection failed/iu);
            await $('[data-testid="ssh-error"] summary').click();
            const details = $('[data-testid="ssh-error"] details pre');
            await details.waitForDisplayed();
            expect(await details.getText()).toContain("source-read-failed");
            const text = await browser.execute(
              () => document.querySelector('[data-testid="ssh-dialog"]')?.textContent ?? "",
            );
            expect(text).not.toContain(invalidCredential);
            expect(text).not.toContain(config.password);
            expect((await readRemoteTabSnapshot()).remoteSessionId).toBeNull();
          } finally {
            await atomicWritePrivateTextFile(paths.configFile, validPersonalConfig);
          }

          // 仅修复参与同步的 Personal 文件，保留损坏的历史账号凭据直到远端就绪。
          await $('[data-testid="ssh-error"]')
            .$('.//button[normalize-space(.)="重试" or normalize-space(.)="Retry"]')
            .click();
          await waitForSSHDirectoryStep(CASE_MARKER);
          await selectSSHRemoteDirectory(workspacePath, CASE_MARKER);
          await waitForWorkspaceApp(workspacePath, SSH_WORKSPACE_READY_TIMEOUT_MS);
          const tab = await waitForRemoteTab({
            caseMarker: CASE_MARKER,
            expectedPath: workspacePath,
          });
          expect(parseRemoteWorkspaceIdentity(tab.workspaceIdentity!)).toMatchObject({
            kind: "server",
            workspacePath,
          });
          expect(tab.remoteHost).toBe(config.host);
          expect(tab.secretPersistedInTab).toBe(false);
          expect((await personal.read()).defaultModelSelection).toEqual(defaultModelSelection);
          await expect($('[data-testid="chat-model-select-trigger"]')).toHaveText(
            /^(管理模型|Manage models)$/iu,
          );
          expect(await readHostProcesses()).toEqual(hosts);
        },
      );
    } finally {
      personal.dispose();
    }
  });
});
