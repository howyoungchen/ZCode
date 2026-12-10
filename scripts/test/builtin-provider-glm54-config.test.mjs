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
const templateIds = ["zai-api", "bigmodel-api", "zai-standard-api", "bigmodel-standard-api"];
for (const filename of ["zcode-builtin.json", "zcode-builtin.test.json"]) {
  const data = JSON.parse(await readFile(resolve(root, "config/provider", filename), "utf8"));
  const rules = decodeZCodeBuiltinRelease(data).config.modelConfigRules;
  const providers = data.config.providerConfigRules;
  test(`${filename}: GLM-5.4 is enabled and scoped to the four API Key templates`, () => {
    const targets = providers.templateRules.filter((p) => templateIds.includes(p.templateId));
    assert.equal(targets.length, 4);
    for (const p of targets) {
      assert.equal(p.config.builtinModelIds[0], "GLM-5.4", p.templateId);
      const input = {
        providerId: "custom",
        apiType: p.config.api.type,
        baseUrl: p.config.api.baseUrl,
        modelId: "GLM-5.4",
      };
      const actual = rules.resolve({ ...input, templateId: p.templateId }).toJSON();
      assert.equal(actual.enabled, true, p.templateId);
      assert.equal(actual.properties.contextWindow, 500000, p.templateId);
      assert.equal(actual.optionSpecs.maxOutputTokens.max, 128000, p.templateId);
      assert.deepEqual(actual.optionSpecs.reasoningLevel.values, ["low", "high", "max"]);
      assert.notEqual(rules.resolve(input).toJSON().properties.contextWindow, 500000);
    }
  });
  test(`${filename}: official account directories omit GLM-5.4`, () => {
    assert.ok(providers.providerRules.every((p) => !p.config.builtinModelIds.includes("GLM-5.4")));
    assert.ok(
      data.config.modelConfigRules.builtinProviderModelRules.every((r) => r.modelId !== "GLM-5.4"),
    );
  });
  test(`${filename}: unrelated GLM names use ordinary custom provider defaults`, () => {
    const input = {
      providerId: "custom",
      apiType: "anthropic-messages",
      baseUrl: "https://example.com/api",
    };
    const generic = rules.resolve({ ...input, modelId: "other-model" }).toJSON();
    for (const modelId of ["GLM-new", "vendor/GlM-preview"]) {
      assert.deepEqual(rules.resolve({ ...input, modelId }).toJSON(), generic);
    }
  });
}

const { normalizeOfficialGlmModelId, OFFICIAL_GLM_MODEL_IDS } = await tsImport(
  pathToFileURL(resolve(root, "packages/shared/src/official-glm-model-id.ts")).href,
  import.meta.url,
);
test("official entitlement model IDs normalize GLM-5.4 casing without rewriting third-party IDs", () => {
  assert.ok(OFFICIAL_GLM_MODEL_IDS.includes("GLM-5.4"));
  assert.equal(normalizeOfficialGlmModelId("glm-5.4"), "GLM-5.4");
  assert.equal(normalizeOfficialGlmModelId("vendor/glm-5.4"), "vendor/glm-5.4");
});
