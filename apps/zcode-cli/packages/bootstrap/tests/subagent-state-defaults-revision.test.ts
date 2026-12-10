import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadZCodeAgentProfiles } from "../src/subagents.js";

const OLD_OVERRIDE = {
  providerId: "account:zai-individual-coding-plan",
  modelId: "GLM-5.4",
  options: { reasoningLevel: "high" },
};
const PLUGIN_OVERRIDE = { providerId: "custom:p", modelId: "plugin-model" };
const roots: string[] = [];

async function setup(state: Record<string, unknown>) {
  const root = await mkdtemp(join(tmpdir(), "zcode-subagent-revision-"));
  roots.push(root);
  const stateFile = join(root, "v2", "agents-state.json");
  await mkdir(join(root, "v2"), { recursive: true });
  await writeFile(stateFile, JSON.stringify(state));
  const load = () =>
    loadZCodeAgentProfiles({ storageRoot: root, workingDirectory: join(root, "project") });
  const read = async () => JSON.parse(await readFile(stateFile, "utf8")) as Record<string, unknown>;
  return { load, read, stateFile };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("通用版升级保留内置模型选择", () => {
  it("缺少修订标记：保留内置和插件覆盖、继承设置及禁用列表", async () => {
    const { load, read } = await setup({
      disabledAgentIds: ["user:user:x"],
      builtInModelSelectionOverrides: { Explore: OLD_OVERRIDE, "general-purpose": OLD_OVERRIDE },
      builtInModelInheritParent: ["Explore"],
      pluginAgentModelSelectionOverrides: { "plugin:a@b:c": PLUGIN_OVERRIDE },
    });
    const loaded = await load();
    expect(loaded.builtInModelSelectionOverrides).toEqual({ Explore: OLD_OVERRIDE, "general-purpose": OLD_OVERRIDE });
    expect(loaded.pluginAgentModelSelectionOverrides).toEqual({ "plugin:a@b:c": PLUGIN_OVERRIDE });
    expect(await read()).toMatchObject({
      builtInModelSelectionOverrides: { Explore: OLD_OVERRIDE, "general-purpose": OLD_OVERRIDE },
      disabledAgentIds: ["user:user:x"],
      builtInModelInheritParent: ["Explore"],
      pluginAgentModelSelectionOverrides: { "plugin:a@b:c": PLUGIN_OVERRIDE },
    });
  });

  it("旧双 map（未发布的中间格式）读取旧模型及其档位", async () => {
    const { load, read } = await setup({
      builtInModelOverrides: { Explore: "builtin:zai-coding-plan/glm-4.6" },
      builtInThoughtLevelOverrides: { Explore: "high" },
    });
    expect((await load()).builtInModelSelectionOverrides).toMatchObject({
      Explore: { modelId: "GLM-4.6", options: { reasoningLevel: "high" } },
    });
    expect((await read()).builtInModelDefaultsRevision).toBeUndefined();
  });

  it("已有修订标记时继续保留覆盖", async () => {
    const { load, read, stateFile } = await setup({
      builtInModelDefaultsRevision: 1,
      disabledAgentIds: [],
    });
    await writeFile(
      stateFile,
      JSON.stringify({
        ...(await read()),
        builtInModelSelectionOverrides: { Explore: OLD_OVERRIDE },
      }),
    );
    const loaded = await load();
    expect(loaded.builtInModelSelectionOverrides).toEqual({ Explore: OLD_OVERRIDE });
    expect((await read()).builtInModelSelectionOverrides).toEqual({ Explore: OLD_OVERRIDE });
  });
});

describe("读取「跟随主模型」列表", () => {
  it("只保留合法、去重的内置名称；已有具体覆盖的 agent 以覆盖为准", async () => {
    const { load } = await setup({
      builtInModelDefaultsRevision: 1,
      builtInModelSelectionOverrides: { Explore: OLD_OVERRIDE },
      builtInModelInheritParent: ["Explore", "general-purpose", "general-purpose", "unknown", 3],
    });
    const loaded = await load();
    expect(loaded.builtInModelInheritParent).toEqual(["general-purpose"]);
    expect(loaded.builtInModelSelectionOverrides).toEqual({ Explore: OLD_OVERRIDE });
  });

  it("文件缺失或损坏：按「默认」处理", async () => {
    const { load, stateFile } = await setup({});
    await writeFile(stateFile, "{ not json");
    const loaded = await load();
    expect(loaded.builtInModelInheritParent).toEqual([]);
    expect(loaded.builtInModelSelectionOverrides).toEqual({});
  });
});
