import type { ReactNode } from "react";

export function SettingsFormActions({
  leadingAction,
  children,
}: {
  leadingAction?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 pt-1">
      {leadingAction}
      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
        {children}
      </div>
    </div>
  );
}
