import { useRef, type ReactNode } from "react";
import { FileUp, LoaderCircle, Plus } from "lucide-react";
import {
  TID_MODEL_PROVIDER_ADD_PROVIDER_BUTTON,
  TID_MODEL_PROVIDER_IMPORT_PROVIDER_BUTTON,
  TID_MODEL_PROVIDER_IMPORT_PROVIDER_INPUT,
} from "@zcode/shared/test-ids";
import { cn } from "@/components/lib/utils.js";
import { Button } from "@/components/ui/button.js";
import type { ModelProviderNavGroup } from "@/settings/model-provider-section/constants.js";
import { ModelProviderSectionNavigation } from "@/settings/model-provider-section/Navigation.js";
import { ProviderDetailFeedbackBoundary } from "@/settings/model-provider-section/ProviderDetailFeedback.js";
import { SettingsResourceHeaderActions } from "@/settings/SettingsResourceHeaderActions.js";

const providerActionClassName =
  "h-auto min-h-7 min-w-0 shrink rounded-lg wrap-anywhere whitespace-normal";

interface ModelProviderSectionLayoutProps {
  description: string;
  refreshLabel: string;
  loadingLabel: string;
  presetLoading: boolean;
  customLoading: boolean;
  onRefresh: () => void;
  addProviderLabel: string;
  onAddProvider: () => void;
  importProviderLabel: string;
  importingProvider: boolean;
  creatingProvider: boolean;
  onImportProviderFile: (file: File) => Promise<void>;
  navigationGroups: ModelProviderNavGroup[];
  selectedNodeKey: string | null;
  onSelectNavItem: (item: ModelProviderNavGroup["items"][number]) => void;
  onReorderProviderIds?: (providerIds: string[]) => Promise<void>;
  reorderableProviderIds?: ReadonlySet<string>;
  children: ReactNode;
}

export function shouldShowModelProviderRefreshLoading(params: {
  presetLoading: boolean;
  customLoading: boolean;
}): boolean {
  return params.presetLoading || params.customLoading;
}

export function ModelProviderSectionLayout({
  description,
  refreshLabel,
  loadingLabel,
  presetLoading,
  customLoading,
  onRefresh,
  addProviderLabel,
  onAddProvider,
  importProviderLabel,
  importingProvider,
  creatingProvider,
  onImportProviderFile,
  navigationGroups,
  selectedNodeKey,
  onSelectNavItem,
  onReorderProviderIds,
  reorderableProviderIds,
  children,
}: ModelProviderSectionLayoutProps) {
  const importInputRef = useRef<HTMLInputElement>(null);
  const refreshButtonLoading = shouldShowModelProviderRefreshLoading({
    presetLoading,
    customLoading,
  });
  // 隐藏官方预设之后，首次配置页的空分组不应占用详情区域宽度。
  const showNavigation =
    refreshButtonLoading || navigationGroups.some((group) => group.items.length > 0);
  const importDisabled = importingProvider || creatingProvider;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 compact-web:flex-col">
        <p className="min-w-0 flex-1 basis-48 text-ui-base leading-6 text-foreground-subtle compact-web:basis-auto">
          {description}
        </p>
        <div className="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2 compact-web:self-end">
          <SettingsResourceHeaderActions
            onRefresh={onRefresh}
            refreshing={refreshButtonLoading}
            refreshLabel={refreshButtonLoading ? loadingLabel : refreshLabel}
          />
          {/* 窄屏长译文会挤压导入文案。刷新可单独换行，添加与导入共同分配剩余宽度。 */}
          <div className="flex min-w-0 max-w-full items-center gap-2">
            <Button
              type="button"
              className={providerActionClassName}
              data-testid={TID_MODEL_PROVIDER_ADD_PROVIDER_BUTTON}
              disabled={importingProvider}
              onClick={onAddProvider}
            >
              <Plus data-icon="inline-start" aria-hidden="true" />
              {addProviderLabel}
            </Button>
            <Button
              type="button"
              variant="outline"
              className={providerActionClassName}
              data-testid={TID_MODEL_PROVIDER_IMPORT_PROVIDER_BUTTON}
              aria-busy={importingProvider || undefined}
              disabled={importDisabled}
              onClick={() => importInputRef.current?.click()}
            >
              {importingProvider ? (
                <LoaderCircle
                  data-icon="inline-start"
                  className="animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <FileUp data-icon="inline-start" aria-hidden="true" />
              )}
              {importProviderLabel}
            </Button>
          </div>
          <input
            ref={importInputRef}
            type="file"
            accept=".yaml,.yml,text/yaml,application/x-yaml"
            data-testid={TID_MODEL_PROVIDER_IMPORT_PROVIDER_INPUT}
            disabled={importDisabled}
            hidden
            onChange={async (event) => {
              const input = event.currentTarget;
              const file = input.files?.[0];
              if (!file) return;
              try {
                await onImportProviderFile(file);
              } finally {
                input.value = "";
              }
            }}
          />
        </div>
      </div>

      <div className="overflow-clip rounded-xl border border-border bg-card">
        <div
          className={cn(
            "grid min-h-[36rem] gap-0",
            showNavigation && "grid-cols-[56px_minmax(0,1fr)] md:grid-cols-[224px_minmax(0,1fr)]",
          )}
          data-model-provider-split-panel="true"
        >
          {showNavigation ? (
            <div
              className="min-w-0 border-r border-border"
              data-model-provider-navigation-scroll="true"
            >
              <ModelProviderSectionNavigation
                navigationGroups={navigationGroups}
                selectedNodeKey={selectedNodeKey}
                presetLoading={presetLoading}
                customLoading={customLoading}
                onSelectNavItem={onSelectNavItem}
                onReorderProviderIds={onReorderProviderIds}
                reorderableProviderIds={reorderableProviderIds}
              />
            </div>
          ) : null}
          <div
            className="relative min-w-0 p-4 pb-20 sm:p-6 sm:pb-24"
            data-model-provider-detail-scroll="true"
          >
            <ProviderDetailFeedbackBoundary key={selectedNodeKey ?? "unselected-provider"}>
              {children}
            </ProviderDetailFeedbackBoundary>
          </div>
        </div>
      </div>
    </div>
  );
}
