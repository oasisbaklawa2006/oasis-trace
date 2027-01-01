import { useEffect, useState } from "react";
import { Loader2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { subscribeLoad, type LoadStatus } from "@/lib/loadStatus";

const QUIET_MS = 300;

/** Shown on every staff screen while its first reads run, and whenever one of them failed. */
export default function LoadNotice() {
  const [status, setStatus] = useState<LoadStatus>({ pending: 0, failed: 0 });
  const [loaded, setLoaded] = useState(false);
  const [started, setStarted] = useState(false);

  useEffect(() => subscribeLoad(setStatus), []);
  useEffect(() => {
    if (status.pending > 0) {
      setStarted(true);
      return undefined;
    }
    if (!started) return undefined;
    const timer = setTimeout(() => { setLoaded(true); }, QUIET_MS);
    return () => { clearTimeout(timer); };
  }, [status.pending, started]);

  if (status.failed > 0) {
    return (
      <div role="alert" className="no-print sticky top-16 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-destructive bg-card px-6 py-3 text-sm font-semibold text-destructive lg:top-0">
        <span className="flex items-center gap-2">
          <TriangleAlert size={18} />
          Could not load live data. Blank lists and zeros below may be wrong.
        </span>
        <Button variant="destructive" size="sm" onClick={() => { window.location.reload(); }}>Try again</Button>
      </div>
    );
  }
  if (loaded || status.pending === 0) return null;
  return (
    <div role="status" className="no-print flex items-center gap-2 border-b bg-secondary px-6 py-2 text-sm text-secondary-foreground">
      <Loader2 size={16} className="animate-spin" /> Loading…
    </div>
  );
}
