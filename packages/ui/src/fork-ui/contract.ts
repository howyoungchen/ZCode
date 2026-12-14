import type { ChatGptPlanAction, ChatGptPlanStatus } from "@zcode/shared/chatgpt-plan";
import type { ModelSelection } from "@zcode/shared/model-selection";
import type { ModelSelectionView } from "@zcode/provider";
import type { useConversationStatistics } from "@/hooks/useUsageStats.js";

export interface GenericApiKeyFormProps {
  onSaved: () => void | Promise<void>;
  onOpenProviderSettings: () => void;
}

export interface ChatGptPlanSettingsState {
  readonly status?: ChatGptPlanStatus;
  readonly failed: boolean;
  readonly pending: ReadonlySet<ChatGptPlanAction>;
  request(action: ChatGptPlanAction): Promise<void>;
}

export interface ChatGptPlanConnectionProps {
  connection: ChatGptPlanSettingsState;
  modelSelectionView?: ModelSelectionView | null;
  onSaveDefaultModelSelection?: (selection: ModelSelection) => Promise<void>;
  onBack?: () => void;
  onDisconnect: () => void;
}

export interface ConversationUsageIconsProps {
  target: Parameters<typeof useConversationStatistics>[0];
  blocked: boolean;
}
