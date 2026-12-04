import { useId } from "react";
import {
  TID_SETTINGS_PERSONALIZATION_CANCEL,
  TID_SETTINGS_PERSONALIZATION_SAVE,
  TID_SETTINGS_PERSONALIZATION_SIZE_HINT,
} from "@zcode/shared/test-ids";
import { Button } from "@/components/ui/button.js";
import { usePromptPreferences } from "@/hooks/useSettingService.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { SettingsFormActions } from "@/settings/SettingsFormActions.js";
import { SettingsFormTextarea } from "@/settings/SettingsFormTextarea.js";

export function PersonalizationSection({ isDesktop }: { isDesktop: boolean }) {
  const { intl } = useZCodeIntl();
  return isDesktop ? (
    <PromptPreferencesEditor />
  ) : (
    <p className="text-ui-base leading-6 text-foreground-subtle">
      {intl.formatMessage({ id: "settings.personalization.localOnly" })}
    </p>
  );
}

function PromptPreferencesEditor() {
  const { intl } = useZCodeIntl();
  const prompt = usePromptPreferences();
  const id = useId();
  return (
    <form
      className="min-w-0 space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        void prompt.save();
      }}
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          void prompt.save();
        }
      }}
    >
      <p className="text-ui-base text-foreground-subtle">
        {intl.formatMessage({ id: "settings.personalization.description" })}
      </p>
      {prompt.readState === "loading" ? (
        <p role="status" className="text-ui-base text-foreground-subtle">
          {intl.formatMessage({ id: "common.loading" })}
        </p>
      ) : null}
      {prompt.readState === "error" || prompt.readState === "saved-error" ? (
        <div className="space-y-2">
          <p role="alert" className="text-ui-base text-destructive">
            {intl.formatMessage({
              id:
                prompt.readState === "saved-error"
                  ? "settings.personalization.restoreAfterReadFailure"
                  : "settings.personalization.loadFailed",
            })}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={prompt.saving}
            onClick={() => void prompt.load()}
          >
            {intl.formatMessage({ id: "common.retry" })}
          </Button>
        </div>
      ) : null}
      <div className="space-y-2">
        <label htmlFor={id} className="block text-ui-base font-medium">
          {intl.formatMessage({ id: "settings.personalization.system" })}
        </label>
        <SettingsFormTextarea
          id={id}
          data-testid="system-prompt-editor"
          value={prompt.draft}
          disabled={!prompt.canEdit}
          aria-invalid={prompt.systemRequired || prompt.overLimit}
          spellCheck={false}
          className="min-h-64"
          onChange={(event) => prompt.update(event.target.value)}
        />
      </div>
      {prompt.systemRequired ? (
        <p role="status" className="text-ui-base text-destructive">
          {intl.formatMessage({ id: "settings.personalization.systemRequired" })}
        </p>
      ) : null}
      {prompt.overLimit ? (
        <p
          role="status"
          className="text-ui-base text-destructive"
          data-testid={TID_SETTINGS_PERSONALIZATION_SIZE_HINT}
        >
          {intl.formatMessage({ id: "settings.personalization.sizeOverLimit" })}
        </p>
      ) : null}
      <SettingsFormActions>
        <Button
          type="submit"
          size="lg"
          disabled={!prompt.canSave}
          data-testid={TID_SETTINGS_PERSONALIZATION_SAVE}
        >
          {intl.formatMessage({ id: "common.save" })}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="lg"
          disabled={!prompt.canEdit || !prompt.dirty}
          onClick={prompt.cancel}
          data-testid={TID_SETTINGS_PERSONALIZATION_CANCEL}
        >
          {intl.formatMessage({ id: "common.cancel" })}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="lg"
          // 俄语等长文案在单个按钮已占满一行时仍需完整显示。
          className="h-auto min-h-8 max-w-full whitespace-normal"
          disabled={!prompt.canReset}
          onClick={() => void prompt.reset()}
          data-testid="system-prompt-reset"
        >
          {intl.formatMessage({ id: "settings.personalization.resetSystem" })}
        </Button>
        {prompt.dirty ? (
          <span className="self-center text-ui-base text-foreground-subtle">
            {intl.formatMessage({ id: "settings.personalization.unsaved" })}
          </span>
        ) : null}
      </SettingsFormActions>
    </form>
  );
}
