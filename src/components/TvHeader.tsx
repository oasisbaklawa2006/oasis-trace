import type { ReactNode } from "react";
import { clockTime } from "@/lib/tvBoard";

export default function TvHeader({ title, now, children }: { title: string; now: Date; children?: ReactNode }) {
  return (
    <header className="mb-4 flex shrink-0 items-end justify-between gap-6 border-b border-[#b38c4e]/60 pb-3">
      <div>
        <p className="text-xl font-semibold tracking-[0.3em] text-[#d8b878]">OASIS TRACE</p>
        <h1 className="text-4xl font-bold">{title}</h1>
      </div>
      <div className="flex items-end gap-6">
        {children}
        <p className="text-5xl font-semibold" aria-label="Time now">{clockTime(now)}</p>
      </div>
    </header>
  );
}
