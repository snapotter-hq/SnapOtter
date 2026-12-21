import type { ReactNode } from "react";

export function PanelEmpty({ testId, children }: { testId: string; children: ReactNode }) {
  return (
    <div
      data-testid={testId}
      className="flex h-full items-start justify-center px-4 py-8 text-center text-sm text-muted-foreground"
    >
      <p>{children}</p>
    </div>
  );
}
