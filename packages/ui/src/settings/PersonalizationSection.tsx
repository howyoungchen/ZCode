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
      {prompt.readState === "error" ? (
        <div className="space-y-2">
          <p role="alert" className="text-ui-base text-destructive">
            {intl.formatMessage({ id: "settings.personalization.loadFailed" })}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => void prompt.load()}>
            {intl.formatMessage({ id: "common.retry" })}
          </Button>
        </div>
      ) : null}
      <PromptField
        label={intl.formatMessage({ id: "settings.personalization.system" })}
        value={prompt.draft.systemPrompt}
        disabled={!prompt.canEdit}
        invalid={prompt.systemRequired}
        className="min-h-64"
        testId="system-prompt-editor"
        onChange={(text) => prompt.update("systemPrompt", text)}
      />
      <div className="space-y-3 border-t border-border pt-5">
        <p className="text-ui-base text-foreground-subtle">
          {intl.formatMessage({ id: "settings.personalization.affixDescription" })}
        </p>
        <PromptField
          label={intl.formatMessage({ id: "settings.personalization.userPrefix" })}
          value={prompt.draft.userPrefix}
          disabled={!prompt.canEdit}
          testId="user-prompt-prefix"
          onChange={(text) => prompt.update("userPrefix", text)}
        />
        <PromptField
          label={intl.formatMessage({ id: "settings.personalization.userSuffix" })}
          value={prompt.draft.userSuffix}
          disabled={!prompt.canEdit}
          testId="user-prompt-suffix"
          onChange={(text) => prompt.update("userSuffix", text)}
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
          disabled={!prompt.canReset}
          onClick={prompt.reset}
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

function PromptField({
  label,
  value,
  disabled,
  invalid,
  className,
  testId,
  onChange,
}: {
  label: string;
  value: string;
  disabled: boolean;
  invalid?: boolean;
  className?: string;
  testId: string;
  onChange: (text: string) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-ui-base font-medium">
        {label}
      </label>
      <SettingsFormTextarea
        id={id}
        data-testid={testId}
        value={value}
        disabled={disabled}
        aria-invalid={invalid}
        spellCheck={false}
        className={className ?? "min-h-20"}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
