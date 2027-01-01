/** Wall screens keep their last good figures, so they must say when those stopped updating. */
export default function StaleNotice({ readAt, warning }: { readAt: Date | null; warning: string }) {
  return (
    <div role="alert" className="mb-4 shrink-0 rounded-2xl border-4 border-destructive bg-destructive/15 p-4 text-center text-3xl font-bold text-destructive">
      Not updating. {readAt ? `Last read at ${readAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.` : "Nothing has been read yet."} {warning}
    </div>
  );
}
