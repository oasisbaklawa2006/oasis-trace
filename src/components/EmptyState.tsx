import { ReactNode } from "react";
import { useLoadFailed } from "@/hooks/useLoadFailed";
import { Inbox } from "lucide-react";

export function EmptyState({
  icon, title, description, action,
}: { icon?: ReactNode; title: string; description?: string; action?: ReactNode }) {
  // An empty state is a claim that there is nothing. A failed read cannot support it.
  const failed = useLoadFailed();
  const heading = failed ? "Could not load" : title;
  const detail = failed ? "Use Try again in the warning above." : description;
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed bg-surface-muted/40 px-6 py-14 text-center">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-card text-muted-foreground shadow-soft">
        {icon ?? <Inbox size={22} />}
      </div>
      <h2 className="text-base font-semibold">{heading}</h2>
      {detail && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{detail}</p>}
      {action && !failed && <div className="mt-4">{action}</div>}
    </div>
  );
}
