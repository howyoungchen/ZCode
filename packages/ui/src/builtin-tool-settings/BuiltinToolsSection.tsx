import { useState } from "react";
import { forkFeatures } from "@zcode/shared/fork-edition";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import { Switch } from "@/components/ui/switch.js";
import { Alert, AlertDescription } from "@/components/ui/alert.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { SettingsSearchInput } from "@/settings/SettingsSearchInput.js";
import { useBuiltinToolSettings } from "./useBuiltinToolSettings.js";

export function BuiltinToolsSection() {
  const { intl } = useZCodeIntl();
  const { tools, readFailed, saving, saveFailed, update, retry } = useBuiltinToolSettings();
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const visibleTools = (tools ?? [])
    .filter((tool) => forkFeatures.offPeak || tool.condition !== "offPeak")
    .map((tool) => {
      const id = `settings.builtinTools.tool.${tool.name}`;
      // IntlInstance 缺少译文时返回消息 ID，目录仍可使用 CLI 提供的原文。
      const localizedDescription = intl.formatMessage({ id });
      return {
        ...tool,
        description: localizedDescription === id ? tool.description : localizedDescription,
      };
    })
    .filter(
      ({ name, description }) =>
        !query || name.toLowerCase().includes(query) || description.toLowerCase().includes(query),
    );
  const groups = Object.groupBy(visibleTools, (tool) => tool.category);

  return (
    <div className="min-w-0 space-y-4">
      <p className="text-ui-base text-foreground-subtle">
        {intl.formatMessage({ id: "settings.builtinTools.description" })}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <SettingsSearchInput
          data-testid="builtin-tool-search"
          aria-label={intl.formatMessage({ id: "settings.builtinTools.search" })}
          placeholder={intl.formatMessage({ id: "settings.builtinTools.search" })}
          containerClassName="min-w-36 flex-1"
          clearLabel={intl.formatMessage({ id: "settings.builtinTools.clearSearch" })}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onClear={() => setSearch("")}
        />
        <Button
          type="button"
          variant="outline"
          className="h-9"
          data-testid="builtin-tools-reset"
          disabled={saving || readFailed || !tools?.some((tool) => !tool.configuredEnabled)}
          onClick={() => void update({ reset: true })}
        >
          {intl.formatMessage({ id: "settings.builtinTools.reset" })}
        </Button>
      </div>
      {readFailed || saveFailed ? (
        <Alert className="flex flex-wrap items-center justify-between gap-2 border-0 bg-destructive-surface px-3 py-2">
          <AlertDescription className="text-destructive-surface-foreground">
            {intl.formatMessage({
              id: readFailed
                ? "settings.builtinTools.readFailed"
                : "settings.builtinTools.saveFailed",
            })}
          </AlertDescription>
          {readFailed ? (
            <Button type="button" variant="outline" className="ml-auto" onClick={retry}>
              {intl.formatMessage({ id: "common.retry" })}
            </Button>
          ) : null}
        </Alert>
      ) : tools === null ? (
        <p role="status" className="text-ui-base text-foreground-subtle">
          {intl.formatMessage({ id: "common.loading" })}
        </p>
      ) : visibleTools.length === 0 ? (
        <p role="status" className="text-ui-base text-foreground-subtle">
          {intl.formatMessage({ id: "settings.builtinTools.empty" })}
        </p>
      ) : null}
      {Object.entries(groups).map(([category, items]) => (
        <details
          key={query ? `${category}:search` : category}
          open
          className="rounded-xl border border-border bg-card"
        >
          <summary className="cursor-pointer px-4 py-2.5 text-ui-base font-medium text-foreground">
            {intl.formatMessage({ id: `settings.builtinTools.category.${category}` })}
          </summary>
          <ul className="divide-y divide-border border-t border-border">
            {items.map((tool) => {
              const statuses = [
                tool.internal && "settings.builtinTools.internal",
                tool.shouldDefer && "settings.builtinTools.deferred",
                !tool.enabled && tool.configuredEnabled && "settings.builtinTools.unavailable",
                tool.condition !== "always" && `settings.builtinTools.condition.${tool.condition}`,
              ].filter((id) => typeof id === "string");
              const hasDependencyNote = tool.name === "Read" || tool.name === "ExitPlanMode";
              const dependencyNoteId = `builtin-tool-dependency-${tool.name}`;
              return (
                <li
                  key={tool.name}
                  data-builtin-tool
                  data-testid={`builtin-tool-${tool.name}`}
                  className="flex items-start justify-between gap-4 px-4 py-3"
                >
                  <div className="min-w-0 space-y-1">
                    <h3 className="break-words text-ui-base font-medium text-foreground">
                      {tool.name}
                    </h3>
                    <p className="text-ui-sm text-foreground-subtle">{tool.description}</p>
                    {statuses.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {statuses.map((id) => (
                          <Badge
                            key={id}
                            variant="secondary"
                            className="rounded-md bg-tag text-foreground-subtle"
                          >
                            {intl.formatMessage({ id })}
                          </Badge>
                        ))}
                      </div>
                    ) : null}
                    {hasDependencyNote ? (
                      <p
                        id={dependencyNoteId}
                        className="text-ui-sm text-warning-surface-foreground"
                      >
                        {intl.formatMessage({
                          id: `settings.builtinTools.dependency.${tool.name}`,
                        })}
                      </p>
                    ) : null}
                  </div>
                  {!tool.internal ? (
                    <Switch
                      aria-label={tool.name}
                      aria-describedby={hasDependencyNote ? dependencyNoteId : undefined}
                      checked={tool.configuredEnabled}
                      disabled={saving || readFailed}
                      data-testid={`builtin-tool-toggle-${tool.name}`}
                      onCheckedChange={(enabled) => void update({ name: tool.name, enabled })}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </details>
      ))}
    </div>
  );
}
