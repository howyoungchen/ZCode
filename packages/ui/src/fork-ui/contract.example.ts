import type { ChatGptPlanSettingsState, GenericApiKeyFormProps } from "./contract.js";

export async function acknowledgePlanWelcome(connection: ChatGptPlanSettingsState): Promise<void> {
  if (connection.status?.welcomePending) await connection.request("acknowledgeWelcome");
}

export const genericSetupExample: GenericApiKeyFormProps = {
  onSaved: () => {},
  onOpenProviderSettings: () => {},
};
