import type { ReactNode } from "react";
import { useLoadFailed } from "@/hooks/useLoadFailed";

/** The "nothing here" line of a list. It never says so when the list could not be read. */
export default function EmptyText({ className, children }: { className: string; children: ReactNode }) {
  const failed = useLoadFailed();
  return <p className={className}>{failed ? "Could not load." : children}</p>;
}
