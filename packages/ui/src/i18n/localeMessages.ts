import type { Locale } from "@zcode/shared";
import zhCN from "./locales/zh-CN.js";
import enUS from "./locales/en-US.js";
import jaJP from "./locales/ja-JP.js";
import ruRU from "./locales/ru-RU.js";
import koKR from "./locales/ko-KR.js";
import esES from "./locales/es-ES.js";
import ptBR from "./locales/pt-BR.js";
import idID from "./locales/id-ID.js";
import hiIN from "./locales/hi-IN.js";
import trTR from "./locales/tr-TR.js";

// 强度档位和独立标题在所有语言下统一用英文。只覆盖这些词条，避免将占位、说明或整句提示也切成英文。
const englishEffortLabels = Object.fromEntries(
  Object.entries(enUS).filter(
    ([id]) =>
      id.startsWith("chat.toolbar.thoughtLevel.value.") ||
      id === "chat.toolbar.combined.effort" ||
      id === "chat.toolbar.thoughtLevel.label" ||
      id === "chat.toolbar.thoughtLevel.tooltip" ||
      id === "chatgptPlan.defaultReasoning",
  ),
);

function withEnglishFallback(messages: Record<string, string>) {
  return { ...enUS, ...messages, ...englishEffortLabels };
}

/**
 * 语言 → 翻译消息映射。IntlProvider 与 ErrorBoundary 共用这一份。
 * 中英以外的文案表可能缺 key（例如官方版本安全校验文案只有中英），缺失时先回退 en-US，
 * 避免界面直接露出 key；中文表完整，只覆盖强度词条。
 */
export const LOCALE_MESSAGES: Record<Locale, Record<string, string>> = {
  "zh-CN": { ...zhCN, ...englishEffortLabels },
  "en-US": enUS,
  "ja-JP": withEnglishFallback(jaJP),
  "ko-KR": withEnglishFallback(koKR),
  "es-ES": withEnglishFallback(esES),
  "pt-BR": withEnglishFallback(ptBR),
  "ru-RU": withEnglishFallback(ruRU),
  "id-ID": withEnglishFallback(idID),
  "hi-IN": withEnglishFallback(hiIN),
  "tr-TR": withEnglishFallback(trTR),
};
