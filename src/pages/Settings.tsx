import { staffMessage } from "@/lib/staffMessage";
import { useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { supabaseConfigured } from "@/lib/supabase";
import { demo } from "@/lib/demoStore";
import { toast } from "sonner";
import {
  feedback, getVolume, setVolume,
  isMuted, setMuted,
  isFeedbackEnabled, setFeedbackEnabled,
} from "@/lib/scanFeedback";
import { Volume2, VolumeX, Link2 } from "lucide-react";
import { reconcileExternalRefs, type ReconciliationReport } from "@/lib/externalRefSync";

export default function Settings() {
  const [vol, setVol] = useState(Math.round(getVolume() * 100));
  const [muted, setMutedState] = useState(isMuted());
  const [enabled, setEnabledState] = useState(isFeedbackEnabled());
  const [bindingReport, setBindingReport] = useState<ReconciliationReport | null>(null);
  const [syncing, setSyncing] = useState(false);

  async function runReconcile() {
    setSyncing(true);
    try {
      const result = await reconcileExternalRefs();
      setBindingReport(result.report);
      if (result.ok) toast.success(staffMessage(result.message));
      else toast.error(staffMessage(result.message));
    } catch (e: unknown) {
      toast.error(staffMessage(e, "Order matching failed"));
    } finally {
      setSyncing(false);
    }
  }
  return (
    <div>
      <PageHeader eyebrow="Admin" title="Settings & Permissions" description="Scan feedback and system info. Role-based access control is not managed here." />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="ols-card p-5 lg:col-span-2">
          <h2 className="mb-3 text-sm font-semibold">Permissions</h2>
          <p className="text-xs text-muted-foreground">
            Each screen opens only for the roles that work on it. Roles are assigned in Oasis Central, and
            the system checks them again on every save.
          </p>
        </div>

        <div className="ols-card p-5 lg:col-span-2">
          <div className="mb-3 flex items-center gap-2">
            <Link2 size={16} />
            <h2 className="text-sm font-semibold">Central order binding</h2>
          </div>
          <p className="mb-4 text-xs text-muted-foreground">
            Match Trace orders to their Central orders so gate and carton scans can be sent to Central.
          </p>
          <Button onClick={runReconcile} disabled={syncing} className="mb-4">
            {syncing ? "Matching…" : "Match orders now"}
          </Button>
          {bindingReport && (
            <ul className="space-y-1 text-xs">
              <li className="flex justify-between"><span>Total orders</span><span>{bindingReport.total}</span></li>
              <li className="flex justify-between text-success"><span>Bound</span><span>{bindingReport.bound}</span></li>
              <li className="flex justify-between text-warning-foreground"><span>Unbound</span><span>{bindingReport.unbound}</span></li>
              <li className="flex justify-between text-destructive"><span>Invalid</span><span>{bindingReport.invalid}</span></li>
            </ul>
          )}
        </div>

        <div className="ols-card p-5">
          <h2 className="mb-3 text-sm font-semibold">System</h2>
          <ul className="space-y-2 text-sm">
            <li className="flex justify-between"><span className="text-muted-foreground">Data</span><span>{supabaseConfigured ? "Connected" : "Demo data"}</span></li>
          </ul>
          <div className="mt-4 space-y-2">
            <Button variant="outline" className="w-full" onClick={() => { demo.reset(); toast.success("Demo data reset"); setTimeout(() => location.reload(), 500); }}>Reset demo data</Button>
          </div>

          {/* Scan audio + haptics */}
          <div className="mt-5 rounded-xl border bg-surface p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold">Scan feedback</h3>
              <Button
                variant={muted ? "destructive" : "outline"} size="sm"
                onClick={() => { const next = !muted; setMuted(next); setMutedState(next); }}
                title="Emergency mute-all"
              >
                {muted ? <><VolumeX size={14} className="mr-1" /> Muted</> : <><Volume2 size={14} className="mr-1" /> On</>}
              </Button>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Beeps + vibration</span>
              <Switch aria-label="Scan sounds and vibration" checked={enabled} onCheckedChange={(v) => { setFeedbackEnabled(v); setEnabledState(v); }} />
            </div>
            <div className="mt-3">
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Volume</span>
                <span className="font-mono">{vol}%</span>
              </div>
              <Slider label="Scan volume" value={[vol]} min={0} max={100} step={5}
                onValueChange={([v]) => { setVol(v); setVolume(v / 100); }} />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button size="sm" variant="outline" onClick={() => feedback("ok")}>Test OK</Button>
              <Button size="sm" variant="outline" onClick={() => feedback("dup")}>Test Duplicate</Button>
              <Button size="sm" variant="outline" onClick={() => feedback("blocked")}>Test Blocked</Button>
              <Button size="sm" variant="outline" onClick={() => feedback("approval")}>Test Approval</Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
