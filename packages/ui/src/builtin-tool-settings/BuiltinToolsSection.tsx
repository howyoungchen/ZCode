import { useState } from "react";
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
          data-testid="builtin-tools-reset"
          disabled={saving || readFailed || !tools?.some((tool) => !tool.configuredEnabled)}
          onClick={() => void update({ reset: true })}
        >
          {intl.formatMessage({ id: "settings.builtinTools.reset" })}
        </Button>
      </div>
      {readFailed || saveFailed ? (
        <Alert variant="destructive">
          <AlertDescription>
            {intl.formatMessage({
              id: readFailed
                ? "settings.builtinTools.readFailed"
                : "settings.builtinTools.saveFailed",
            })}
            {readFailed ? (
              <Button type="button" variant="ghost" onClick={retry}>
                {intl.formatMessage({ id: "common.retry" })}
              </Button>
            ) : null}
          </AlertDescription>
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
          className="rounded-xl border border-border"
        >
          <summary className="cursor-pointer px-4 py-2.5 text-ui-base font-medium text-foreground">
            {intl.formatMessage({ id: `settings.builtinTools.category.${category}` })}
          </summary>
          <ul className="divide-y divide-border border-t border-border">
            {items.map((tool) => (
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
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-ui-xs text-foreground-subtle">
                    {tool.internal ? (
                      <span>{intl.formatMessage({ id: "settings.builtinTools.internal" })}</span>
                    ) : null}
                    {tool.shouldDefer ? (
                      <span>{intl.formatMessage({ id: "settings.builtinTools.deferred" })}</span>
                    ) : null}
                    {!tool.enabled && tool.configuredEnabled ? (
                      <span>{intl.formatMessage({ id: "settings.builtinTools.unavailable" })}</span>
                    ) : null}
                    {tool.condition !== "always" ? (
                      <span>
                        {intl.formatMessage({
                          id: `settings.builtinTools.condition.${tool.condition}`,
                        })}
                      </span>
                    ) : null}
                  </div>
                </div>
                {!tool.internal ? (
                  <Switch
                    aria-label={tool.name}
                    checked={tool.configuredEnabled}
                    disabled={saving || readFailed}
                    data-testid={`builtin-tool-toggle-${tool.name}`}
                    onCheckedChange={(enabled) => void update({ name: tool.name, enabled })}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ))}
    </div>
  );
}
