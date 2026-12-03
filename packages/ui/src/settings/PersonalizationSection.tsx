import { useCallback, useEffect, useMemo, useState } from "react";
import { createStore, useStore } from "zustand";
import {
  DEFAULT_SYSTEM_PROMPT_CUSTOMIZATION,
  SYSTEM_PROMPT_MODES,
  USER_INSTRUCTIONS_MAX_BYTES,
  type ProjectInstructionsTarget,
  type SystemPromptCustomization,
} from "@zcode/shared";
import {
  TID_SETTINGS_PERSONALIZATION_CANCEL,
  TID_SETTINGS_PERSONALIZATION_EDITOR,
  TID_SETTINGS_PERSONALIZATION_SAVE,
  TID_SETTINGS_PERSONALIZATION_SIZE_HINT,
} from "@zcode/shared/test-ids";
import { Button } from "@/components/ui/button.js";
import { toast } from "@/components/ui/toast.js";
import { useServices } from "@/hooks/useServices.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { SettingsFormActions } from "@/settings/SettingsFormActions.js";
import { SettingsFormTextarea } from "@/settings/SettingsFormTextarea.js";
import { logger } from "@/logger.js";

type PromptScope = "system" | "global" | "project";
type LoadedPrompt = SystemPromptCustomization & { filePath: string };
type PromptFile = {
  read: () => Promise<LoadedPrompt | undefined>;
  write: (draft: SystemPromptCustomization) => Promise<{ filePath: string } | undefined>;
};

const initialDraft = {
  baseline: DEFAULT_SYSTEM_PROMPT_CUSTOMIZATION,
  draft: DEFAULT_SYSTEM_PROMPT_CUSTOMIZATION,
  readState: "loading" as "loading" | "ready" | "error",
  filePath: null as string | null,
  saving: false,
};

function createDraftStore() {
  return createStore(() => ({
    ...initialDraft,
    service: null as object | null,
    targetKey: "",
    generation: 0,
    loadRequestId: 0,
  }));
}

// 卸载分区后仍需保留草稿和在途保存。服务身份与工作区 key 决定 generation，
// loadRequestId 单独阻止保存前读取的旧快照覆盖已提交的内容。
const draftStores = {
  system: createDraftStore(),
  global: createDraftStore(),
  project: createDraftStore(),
};

const editorTestIds = {
  system: {
    editor: "system-prompt-editor",
    save: "system-prompt-save",
    cancel: "system-prompt-cancel",
  },
  global: {
    editor: TID_SETTINGS_PERSONALIZATION_EDITOR,
    save: TID_SETTINGS_PERSONALIZATION_SAVE,
    cancel: TID_SETTINGS_PERSONALIZATION_CANCEL,
  },
  project: {
    editor: "project-prompt-editor",
    save: "project-prompt-save",
    cancel: "project-prompt-cancel",
  },
};

function samePrompt(left: SystemPromptCustomization, right: SystemPromptCustomization) {
  return left.mode === right.mode && left.content === right.content;
}

function formatKb(bytes: number) {
  return `${Math.ceil(bytes / 1024)} KB`;
}

export function PersonalizationSection({
  isDesktop,
  workspacePath,
  workspaceIdentity,
}: {
  isDesktop: boolean;
  workspacePath?: string | null;
  workspaceIdentity?: string;
}) {
  const { intl } = useZCodeIntl();
  if (!isDesktop) {
    return (
      <p className="text-ui-base leading-6 text-foreground-subtle">
        {intl.formatMessage({ id: "settings.personalization.localOnly" })}
      </p>
    );
  }
  return (
    <DesktopPersonalizationEditor
      workspacePath={workspacePath ?? undefined}
      workspaceIdentity={workspaceIdentity}
    />
  );
}

function DesktopPersonalizationEditor({
  workspacePath,
  workspaceIdentity,
}: {
  workspacePath?: string;
  workspaceIdentity?: string;
}) {
  const { intl } = useZCodeIntl();
  const { settingService } = useServices();
  const workspace = useMemo<ProjectInstructionsTarget | undefined>(
    () => (workspacePath ? { workspacePath, workspaceIdentity } : undefined),
    [workspacePath, workspaceIdentity],
  );
  const files = useMemo(() => {
    const userFile = (result: { content: string; filePath: string } | undefined) =>
      result ? { ...result, mode: "append" as const } : undefined;
    return {
      system: {
        read: () => settingService.getSystemPrompt?.() ?? Promise.resolve(undefined),
        write: (draft) => settingService.saveSystemPrompt?.(draft) ?? Promise.resolve(undefined),
      },
      global: {
        read: async () => userFile(await settingService.getUserInstructions()),
        write: (draft) => settingService.saveUserInstructions(draft.content),
      },
      project: workspace
        ? {
            read: async () => userFile(await settingService.getProjectInstructions?.(workspace)),
            write: (draft: SystemPromptCustomization) =>
              settingService.saveProjectInstructions?.(workspace, draft.content) ??
              Promise.resolve(undefined),
          }
        : undefined,
    } satisfies Record<PromptScope, PromptFile | undefined>;
  }, [settingService, workspace]);

  return (
    <div className="min-w-0 space-y-8">
      <PromptFileEditor
        scope="system"
        file={files.system}
        service={settingService}
        targetKey="system"
        workspacePath={workspacePath}
      />
      <PromptFileEditor
        scope="global"
        file={files.global}
        service={settingService}
        targetKey="global"
      />
      {files.project && workspace ? (
        <PromptFileEditor
          scope="project"
          file={files.project}
          service={settingService}
          targetKey={workspace.workspaceIdentity?.trim() || workspace.workspacePath}
        />
      ) : (
        <section className="space-y-2 border-t border-border pt-6">
          <h2 className="text-ui-lg font-medium">
            {intl.formatMessage({ id: "settings.personalization.project" })}
          </h2>
          <p className="text-ui-base text-foreground-subtle">
            {intl.formatMessage({ id: "settings.personalization.projectUnavailable" })}
          </p>
        </section>
      )}
    </div>
  );
}

function PromptFileEditor({
  scope,
  file,
  service,
  targetKey,
  workspacePath,
}: {
  scope: PromptScope;
  file: PromptFile;
  service: object;
  targetKey: string;
  workspacePath?: string;
}) {
  const { intl } = useZCodeIntl();
  const store = draftStores[scope];
  const state = useStore(store);
  const bound = state.service === service && state.targetKey === targetKey;
  const { baseline, draft, filePath, readState, saving } = bound ? state : initialDraft;

  const load = useCallback(async () => {
    const current = store.getState();
    const sameTarget = current.service === service && current.targetKey === targetKey;
    const generation = current.generation + (sameTarget ? 0 : 1);
    const loadRequestId = current.loadRequestId + 1;
    store.setState({
      ...(sameTarget ? {} : initialDraft),
      service,
      targetKey,
      generation,
      loadRequestId,
    });
    try {
      const result = await file.read();
      if (!result) throw new Error("Prompt settings unavailable");
      store.setState((latest) => {
        if (latest.generation !== generation || latest.loadRequestId !== loadRequestId)
          return latest;
        const received = { mode: result.mode, content: result.content };
        const keepDraft =
          !samePrompt(latest.draft, latest.baseline) && samePrompt(received, latest.baseline);
        return {
          baseline: received,
          draft: keepDraft ? latest.draft : received,
          filePath: result.filePath,
          readState: "ready",
        };
      });
    } catch (error) {
      // 缺少基线时不能当空文件来编辑，重试保留当前草稿。
      logger.warn("[PersonalizationSection] 读取提示词失败", {
        scope,
        error: error instanceof Error ? error.message : String(error),
      });
      store.setState((latest) =>
        latest.generation === generation && latest.loadRequestId === loadRequestId
          ? { readState: "error" }
          : latest,
      );
    }
  }, [file, scope, service, store, targetKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const draftBytes = useMemo(() => new TextEncoder().encode(draft.content).length, [draft.content]);
  const ready = readState === "ready";
  const overLimit = draftBytes > USER_INSTRUCTIONS_MAX_BYTES;
  const dirty = ready && !samePrompt(draft, baseline);
  const canSave = dirty && !overLimit && !saving;
  const canEdit = ready && !saving;
  const setDraft = (next: SystemPromptCustomization) => {
    const latest = store.getState();
    if (
      latest.generation === state.generation &&
      latest.service === service &&
      latest.targetKey === targetKey &&
      !latest.saving
    ) {
      store.setState({ draft: next });
    }
  };

  const save = async () => {
    const current = store.getState();
    if (
      !canSave ||
      current.saving ||
      current.generation !== state.generation ||
      !samePrompt(current.draft, draft)
    )
      return;
    const { generation } = current;
    store.setState({ saving: true, loadRequestId: current.loadRequestId + 1 });
    try {
      const result = await file.write(draft);
      if (!result) throw new Error("Prompt settings unavailable");
      if (store.getState().generation !== generation) return;
      store.setState({ saving: false, baseline: draft, filePath: result.filePath });
      toast(intl.formatMessage({ id: "settings.personalization.saved" }));
    } catch (error) {
      logger.warn("[PersonalizationSection] 保存提示词失败", {
        scope,
        error: error instanceof Error ? error.message : String(error),
      });
      if (store.getState().generation !== generation) return;
      store.setState({ saving: false });
      toast(intl.formatMessage({ id: "settings.personalization.saveFailed" }));
    }
  };

  const isSystem = scope === "system";
  const title = intl.formatMessage({ id: `settings.personalization.${scope}` });
  const ids = editorTestIds[scope];

  return (
    <section
      aria-label={title}
      className={isSystem ? "space-y-3" : "space-y-3 border-t border-border pt-6"}
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          void save();
        }
      }}
    >
      <h2 className="text-ui-lg font-medium">{title}</h2>
      {scope === "global" ? (
        <p className="text-ui-base text-foreground-subtle">
          {intl.formatMessage({ id: "settings.personalization.description" })}
        </p>
      ) : null}
      {filePath && !isSystem ? (
        <p className="break-all text-ui-sm text-foreground-subtlest">{filePath}</p>
      ) : null}
      {isSystem ? (
        <>
          <SystemPromptPreview key={workspacePath} workspacePath={workspacePath} />
          <label className="flex flex-wrap items-center gap-2 text-ui-base">
            {intl.formatMessage({ id: "settings.personalization.mode" })}
            <select
              data-testid="system-prompt-mode"
              className="rounded-md border border-input-border bg-background px-2 py-1.5 text-ui-base text-foreground"
              value={draft.mode}
              disabled={!canEdit}
              onChange={(event) => {
                const mode = SYSTEM_PROMPT_MODES.find((value) => value === event.target.value);
                if (mode) setDraft({ ...draft, mode });
              }}
            >
              {SYSTEM_PROMPT_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {intl.formatMessage({ id: `settings.personalization.mode.${mode}` })}
                </option>
              ))}
            </select>
          </label>
          <p className="text-ui-base text-foreground-subtle">
            {intl.formatMessage({ id: `settings.personalization.mode.${draft.mode}.description` })}
          </p>
        </>
      ) : null}
      {readState === "error" ? (
        <div className="space-y-2">
          <p className="text-ui-base text-destructive">
            {intl.formatMessage({ id: "settings.personalization.loadFailed" })}
          </p>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            {intl.formatMessage({ id: "common.retry" })}
          </Button>
        </div>
      ) : null}
      <SettingsFormTextarea
        value={draft.content}
        onChange={(event) => setDraft({ ...draft, content: event.target.value })}
        spellCheck={false}
        disabled={!canEdit}
        className={
          scope === "global" ? "min-h-64 w-full text-ui-base" : "min-h-32 w-full text-ui-base"
        }
        placeholder={intl.formatMessage({ id: "settings.personalization.placeholder" })}
        aria-label={
          scope === "global"
            ? intl.formatMessage({ id: "settings.personalization.editorLabel" })
            : title
        }
        data-testid={ids.editor}
      />
      <div className="flex items-start justify-between gap-3">
        {overLimit ? (
          <p
            className="text-ui-base text-destructive"
            data-testid={scope === "global" ? TID_SETTINGS_PERSONALIZATION_SIZE_HINT : undefined}
          >
            {intl.formatMessage({ id: "settings.personalization.sizeOverLimit" })}
          </p>
        ) : (
          <span />
        )}
        <span
          className={`text-ui-sm ${overLimit ? "text-destructive" : "text-foreground-subtlest"}`}
        >
          {intl.formatMessage(
            { id: "settings.personalization.sizeCount" },
            {
              used: formatKb(draftBytes),
              limit: formatKb(USER_INSTRUCTIONS_MAX_BYTES),
            },
          )}
        </span>
      </div>
      <SettingsFormActions>
        <Button size="lg" disabled={!canSave} onClick={() => void save()} data-testid={ids.save}>
          {intl.formatMessage({ id: "common.save" })}
        </Button>
        <Button
          variant="ghost"
          size="lg"
          disabled={!dirty || saving}
          onClick={() => setDraft(baseline)}
          data-testid={ids.cancel}
        >
          {intl.formatMessage({ id: "common.cancel" })}
        </Button>
        {isSystem ? (
          <Button
            variant="outline"
            size="lg"
            disabled={!canEdit || samePrompt(draft, DEFAULT_SYSTEM_PROMPT_CUSTOMIZATION)}
            onClick={() => setDraft(DEFAULT_SYSTEM_PROMPT_CUSTOMIZATION)}
            data-testid="system-prompt-reset"
          >
            {intl.formatMessage({ id: "settings.personalization.resetSystem" })}
          </Button>
        ) : null}
        {dirty && !overLimit ? (
          <span className="self-center text-ui-base text-foreground-subtle">
            {intl.formatMessage({ id: "settings.personalization.unsaved" })}
          </span>
        ) : null}
      </SettingsFormActions>
    </section>
  );
}

function SystemPromptPreview({ workspacePath }: { workspacePath?: string }) {
  const { intl } = useZCodeIntl();
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-2">
      <Button
        variant="outline"
        size="sm"
        aria-expanded={open}
        data-testid="system-prompt-preview"
        onClick={() => setOpen(!open)}
      >
        {intl.formatMessage({ id: "settings.personalization.preview" })}
      </Button>
      {open ? <DefaultSystemPrompt workspacePath={workspacePath} /> : null}
    </div>
  );
}

function DefaultSystemPrompt({ workspacePath }: { workspacePath?: string }) {
  const { intl } = useZCodeIntl();
  const { zcodeAgentService } = useServices();
  const [preview, setPreview] = useState<string[] | "error" | null>(null);
  useEffect(() => {
    let cancelled = false;
    void zcodeAgentService.getSystemPromptPreview(workspacePath).then(
      (blocks) => {
        if (!cancelled) setPreview(blocks);
      },
      () => {
        if (!cancelled) setPreview("error");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [workspacePath, zcodeAgentService]);

  if (preview === "error") {
    return (
      <p role="alert" className="text-ui-base text-destructive">
        {intl.formatMessage({ id: "settings.personalization.previewFailed" })}
      </p>
    );
  }
  if (!preview) {
    return (
      <p role="status" className="text-ui-base text-foreground-subtle">
        {intl.formatMessage({ id: "common.loading" })}
      </p>
    );
  }
  return (
    <pre
      data-testid="system-prompt-preview-text"
      tabIndex={0}
      className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md border border-border p-3 font-sans text-ui-sm text-foreground-subtle"
    >
      {preview.join("\n\n")}
    </pre>
  );
}
