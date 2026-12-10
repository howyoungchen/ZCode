import { describe, expect, it, vi } from "vitest";
import { createSessionId, type ModelSelection } from "@zcode/contracts";
import { createTestAgentRuntime } from "./test-agent-runtime.js";
import { createTestModelFactory } from "./test-runtime-model.js";
import { createTestSessionEventStore } from "./test-event-store.js";

const CODING_PLAN_PROVIDER = "account:bigmodel-individual-coding-plan";
const FLASH = "GLM-5.3-Flash";

/** 通过 Agent tool 起真实 child，返回 child 请求实际使用的模型与工具面。 */
async function runChild(input: {
  parent: ModelSelection;
  subagentType: "Explore" | "general-purpose";
  inheritParent?: boolean;
  explicit?: ModelSelection;
  resolve: (
    selection: ModelSelection,
    options?: { completeMissingReasoningLevel?: boolean },
  ) => {
    effectiveSelection: ModelSelection | null;
    selectionIssue?: "model-not-found" | "reasoning-level-missing";
  };
}) {
  const resolveEffectiveModelSelection = vi.fn(input.resolve);
  const child: { model?: ModelSelection; tools?: string[] } = {};
  let mainCalls = 0;
  const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };
  const runtime = createTestAgentRuntime(
    createSessionId(`default-flash-${input.subagentType}-${Math.random()}`),
    {
      mode: "yolo",
      workingDirectory: "/workspace/project",
      modelSelection: input.parent,
      subagents: {
        ...(input.inheritParent ? { builtInModelInheritParent: [input.subagentType] } : {}),
        ...(input.explicit
          ? { builtInModelSelectionOverrides: { [input.subagentType]: input.explicit } }
          : {}),
      },
    },
    {
      eventStore: createTestSessionEventStore(),
      resolveEffectiveModelSelection,
      modelFactory: createTestModelFactory({
        async generateText(request, observation) {
          const metadata = observation.invocationContext?.metadata as
            | { querySource?: string }
            | undefined;
          if (metadata?.querySource === "subagent") {
            child.model = {
              providerId: observation.model.providerId,
              modelId: observation.model.modelId,
              options: { reasoningLevel: observation.model.options.reasoningLevel! },
            };
            child.tools = (request.tools ?? []).map((tool: { name: string }) => tool.name);
            return { finishReason: "stop", text: "child done", usage };
          }
          if (++mainCalls === 1)
            return {
              finishReason: "tool-calls",
              text: "",
              usage,
              toolCalls: [
                {
                  id: "call_child",
                  name: "Agent",
                  input: {
                    description: "Research",
                    prompt: "Research code",
                    subagent_type: input.subagentType,
                  },
                },
              ],
            };
          return { finishReason: "stop", text: "done", usage };
        },
      }),
    },
  );
  await runtime.executeTurn("Run the child.");
  return { child, resolveEffectiveModelSelection, runtime };
}

describe("通用版内置子代理的实际模型请求", () => {
  const parent = {
    providerId: CODING_PLAN_PROVIDER,
    modelId: "GLM-5.4",
    options: { reasoningLevel: "high" },
  };

  it.each([undefined, true])("继承主模型和档位（显式继承标记 %s）", async (inheritParent) => {
    const { child, resolveEffectiveModelSelection } = await runChild({
      parent,
      subagentType: "Explore",
      inheritParent,
      resolve: (selection) => ({ effectiveSelection: selection }),
    });
    expect(child.model).toEqual(parent);
    expect(resolveEffectiveModelSelection).not.toHaveBeenCalled();
  });

  it("用户保存的模型覆盖优先", async () => {
    const explicit = { ...parent, modelId: FLASH, options: { reasoningLevel: "max" } };
    const { child } = await runChild({
      parent,
      subagentType: "general-purpose",
      explicit,
      resolve: (selection) => ({ effectiveSelection: selection }),
    });
    expect(child.model).toEqual(explicit);
  });
});
