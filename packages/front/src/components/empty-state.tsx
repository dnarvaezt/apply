import type { ReactNode } from "react";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";

/** Estado vacío con su motivo; `children` dice qué hacer después. */
export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <Empty className="border" data-id="empty-state">
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        {children && <EmptyDescription>{children}</EmptyDescription>}
      </EmptyHeader>
    </Empty>
  );
}
