# Chat Thought Level Control

## 目标

聊天输入框工具栏的 thought level 控件需要直接展示当前思考阶梯文案，让用户不打开额外浮层也能知道当前档位。

## 当前实现

- `packages/ui/src/chat-input-toolbar/ThoughtLevelCycleControl.tsx`
  - 控件默认使用 select 菜单交互，点击后展开当前模型支持的 thought level 列表。
  - 旧版点击循环切换交互保留为 `interactionMode="cycle"` 参数，便于在需要更快切换的场景恢复。
  - 触发器显示脑图标、当前阶梯文案和竖向阶梯条；标准档位使用英文展示名，未知档位沿用来源名称。
  - 当前阶梯文案切换时使用轻量纵向滚动动效；系统开启 reduced motion 时直接静态替换。
  - 桌面宽度展示当前阶梯文案；窄屏沿用工具栏的 `labelVisibilityClassName` 收起文字，保证手机 Web 不挤压输入框。
  - 竖向阶梯进度条只在 composer 的 `sm` 到 `xl` 区间显示：小于 `sm` 的超窄宽度隐藏进度条，仅保留脑图标；达到 `xl` 后进度条随当前阶梯文案出现而隐藏。
  - V4 composer 在小于 `xl` 的窄宽度隐藏下拉箭头，但保留脑图标和上述阶梯条响应规则；继续缩到 `sm` 以下时，trigger 收敛为正方形图标按钮。达到 `xl` 后恢复箭头。
  - tooltip 在按钮显示档位文案时使用 `Thought level`，文案因输入框变窄被收起时改为当前档位文案。
  - 默认点击展开 select 菜单；恢复 `cycle` 模式后点击只循环切换阶梯，不主动弹出 tooltip。
  - `Ctrl+T` 始终保留快速切换语义，按当前展示顺序直接切到下一个 thought level，不打开 select 菜单。
  - `aria-label` 继续使用当前阶梯文案，方便读屏直接读出当前值。

## 档位文案与顺序

所有界面语言下，标准档位及独立的强度标题均使用 `en-US` 文案。合并菜单标题为 `Effort`，独立控件标签为 `Reasoning effort`，提示标题为 `Thought level`，ChatGPT 套餐默认强度字段为 `Default reasoning`。可见文字、读屏名称和滑杆 `aria-valuetext` 使用相同档位名。模型标题、搜索、空档位占位、说明、错误及包含档位的整句提示仍按界面语言显示。

共享 UI 消息表负责展示语言，`thoughtLevelLabelId` 负责值到词条的映射。切换语言不改变选中值，不写模型配置，不改协议。

模型配置提供可选档位及其顺序。控件只做展示投影，不凭 value 或 name 重新排序；下拉菜单、点击循环和 `Ctrl+T` 使用同一配置顺序，末项循环到首项。配置按低到高声明 minimal 在 low 前、ultra 在 max 后；开启是开关语义，不固定插入高与极高之间。

| 原始 value                                                         | 展示名     |
| ------------------------------------------------------------------ | ---------- |
| disabled / false / no / none / nothink / no-think / no_think / off | Off        |
| enable / enabled / on / true                                       | On         |
| default                                                            | Default    |
| minimal                                                            | Minimal    |
| low                                                                | Low        |
| medium                                                             | Medium     |
| high                                                               | High       |
| xhigh / extra-high / extra_high                                    | Extra high |
| max                                                                | Max        |
| ultra                                                              | Ultra      |

文案匹配对 value 去首尾空格并转小写；选中与提交保留原始 value，不合并同名选项。extra-high／extra_high 为保留别名，不额外扩充其他拼写。

light、shallow、balanced、normal、standard、deep、maximum、very-high、very_high 等未知值显示来源提供的 name，仍可选择。不按 name 猜强度或是否关闭，不自动新增档位或改写配置。

阶梯条仅将关闭类 value 视为零强度；非关闭项按其在配置中非关闭项序列的位置递增。即使关闭项不在首位，也不扣减后方关闭项而误显示零进度。未选／失效值保持零进度与占位；单档有效选择只读。

浏览器验收 `thought-level-display.test.mjs`：各支持语言的档位和强度标题保持英文，其他文案跟随语言；中英文覆盖桌面和手机宽度、深浅主题。检查未知名称回退、原值提交、自定义顺序、菜单／键盘／触控／循环一致。阶梯条以及空值／失效／单档边界沿用既有验收。自动任务、Subagent 及工作流中的档位复用同一规则。

## 兼容边界

- Todo153 调整 UI 展示并移除前端名称排序，保留来源顺序；不改变 currentValue 写入、workspace 默认思考等级、请求参数映射或 task realtime 链路。
- 桌面端和 Web 端共用同一 React 组件；手机端只受响应式文字显隐影响，不改变 remote replayable 语义。
- `Ctrl+T` 不依赖触发器 click，避免默认 select 交互覆盖快捷键快速切换。
