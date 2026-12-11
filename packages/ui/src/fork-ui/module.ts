/**
 * fork-ui 模块清单（architecture-governance managed 模块）。
 * 层：ui。修改 requires 时同步更新 architecture-policy.yaml（检查器会校验两者一致）。
 */
export const forkUiModule = {
  id: "fork-ui",
  requires: [
    "chatgpt-plan-contract",
    "fork-edition",
    "local-llm-relay-contract",
    "provider",
    "shared",
    "ui",
  ],
  provides: ["fork-ui"],
  publicEntrypoints: ["index.ts", "contract.ts", "../lib/desktopUpdateMenu.ts"],
} as const;
