import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const root = resolve(import.meta.dirname, "../..");
const { decodeZCodeBuiltinRelease } = await tsImport(
  pathToFileURL(resolve(root, "packages/provider-node/src/zcode-builtin-release.ts")).href,
  import.meta.url,
);
// 通用版采用 TokenHub 的型号级覆盖，旧全局规则仍为自定义 Provider 提供原有上下文。
for (const filename of ["zcode-builtin.json", "zcode-builtin.test.json"]) {
  const data = JSON.parse(await readFile(resolve(root, "config/provider", filename), "utf8"));
  const rules = decodeZCodeBuiltinRelease(data).config.modelConfigRules;
  for (const template of data.config.providerConfigRules.templateRules.filter(({ templateId }) =>
    templateId.startsWith("tencent-tokenhub-"),
  )) {
    test(`${filename}: GLM-5.3 on ${template.templateId} uses 500k`, () => {
      const resolved = rules
        .resolve({
          providerId: "custom",
          templateId: template.templateId,
          modelId: "glm-5.3",
          apiType: template.config.api.type,
          baseUrl: template.config.api.baseUrl,
        })
        .toJSON();
      assert.equal(resolved.properties.contextWindow, 500000);
      assert.equal(resolved.enabled, false);
    });
  }

  test(`${filename}: custom GLM-5.3 and Flash keep existing context rules`, () => {
    const input = {
      providerId: "custom",
      apiType: "anthropic-messages",
      baseUrl: "https://example.com/api",
    };
    for (const modelId of ["glm-5.3", "vendor/GLM-5.3", "GLM-5.3-Flash", "glm-5.3-flashx"]) {
      assert.equal(rules.resolve({ ...input, modelId }).toJSON().properties.contextWindow, 1000000);
    }
  });
}
