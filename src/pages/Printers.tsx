import { staffMessage } from "@/lib/staffMessage";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { listTable } from "@/lib/data";
import { traceMutations } from "@/lib/traceMutations";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusPill } from "@/components/StatusPill";
import { Printer, Wrench, Save } from "lucide-react";
import { generateTSPL, generateZPL, testPrintPayload, type PrinterProfile } from "@/lib/printerCommands";
import { PRINTER_PRESETS, presetByKey } from "@/lib/printerPresets";
import { sendToPrintBridge, checkPrintBridgeHealth, connectionIsConfigured, type PrinterConnection } from "@/lib/printBridge";
import { toast } from "sonner";
import type { PrinterRow } from "@/lib/types";

const DEFAULT_BRIDGE_URL = "http://127.0.0.1:9191";

export default function Printers() {
  const [printers, setPrinters] = useState<PrinterRow[]>([]);
  const [editing, setEditing] = useState<PrinterRow | null>(null);
  const [bridgeOnline, setBridgeOnline] = useState<boolean | null>(null);

  useEffect(() => { reload(); }, []);
  async function reload() { setPrinters(await listTable<PrinterRow>("ols_printers")); }

  useEffect(() => {
    let cancelled = false;
    async function poll() {
      const ok = await checkPrintBridgeHealth(DEFAULT_BRIDGE_URL);
      if (!cancelled) setBridgeOnline(ok);
    }
    poll();
    const id = setInterval(poll, 15000);
    return () => { cancelled = true; clearInterval(id); };
  }, []);

  return (
    <div>
      <PageHeader
        eyebrow="Setup"
        title="Printer Management"
        description="TSPL & ZPL command generation, calibration, presets for TSC TE244, Zebra GK420, XPrinter, generic TSPL/ZPL."
        actions={
          <div className="flex items-center gap-2 text-xs">
            <span className={`h-2 w-2 rounded-full ${bridgeOnline ? "bg-success" : "bg-destructive"}`} />
            <span className="text-muted-foreground">
              Local print bridge ({DEFAULT_BRIDGE_URL}): {bridgeOnline === null ? "checking…" : bridgeOnline ? "online" : "offline"}
            </span>
          </div>
        }
      />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {printers.map(p => <PrinterCard key={p.id} printer={p} onEdit={() => setEditing(p)} />)}
      </div>
      <p className="mt-4 text-xs text-muted-foreground">
        Commands are generated client-side. Configure a printer's bridge URL, host and port below to send a test print
        directly via the local print bridge (<code className="font-mono">node scripts/print-bridge.mjs</code>) — otherwise they're copied to clipboard.
      </p>
      {editing && (
        <CalibrationDrawer printer={editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />
      )}
    </div>
  );
}

function PrinterCard({ printer, onEdit }: { printer: PrinterRow; onEdit: () => void }) {
  const profile: PrinterProfile & PrinterConnection = (printer.settings as PrinterProfile & PrinterConnection) || {};
  const hasConnection = connectionIsConfigured(profile);
  const [sending, setSending] = useState(false);

  async function testPrint() {
    const payload = testPrintPayload(profile);
    const cmd = printer.command_lang === "ZPL" ? generateZPL(payload) : generateTSPL(payload);

    if (connectionIsConfigured(profile)) {
      setSending(true);
      const result = await sendToPrintBridge(profile, cmd);
      setSending(false);
      if (result.ok) { toast.success("Test print sent", { description: staffMessage(result.message) }); return; }
      toast.error("Print bridge send failed", { description: staffMessage(result.message) });
      // Fall through to clipboard so the operator still has the commands.
    }

    try {
      navigator.clipboard.writeText(cmd);
      toast.success("Test print commands copied", { description: `${printer.command_lang} for ${printer.name}` });
    } catch { toast.error("Clipboard unavailable", { description: "Open browser print dialog instead." }); }
  }
  return (
    <div className="ols-card p-5">
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-primary text-primary-foreground"><Printer size={18} /></div>
          <div>
            <p className="text-sm font-semibold">{printer.name}</p>
            <p className="text-xs text-muted-foreground">{printer.model} · {printer.command_lang}</p>
          </div>
        </div>
        <StatusPill status={printer.status} />
      </div>
      <div className="mt-4 space-y-2 text-xs">
        <Stat row="Darkness" v={String(profile.darkness ?? "—")} />
        <Stat row="Speed" v={String(profile.speed ?? "—")} />
        <Stat row="Gap mm" v={String(profile.gapMm ?? 3)} />
        <Stat row="Black-mark mm" v={profile.blackMarkMm ? String(profile.blackMarkMm) : "—"} />
        <Stat row="DPI" v={String(profile.dpi ?? 203)} />
        <Stat row="Thermal Y mm" v={String(profile.thermalOffsetMm ?? 0)} />
        <Stat row="X offset mm" v={String(profile.xOffsetMm ?? 0)} />
        <Stat row="Network target" v={hasConnection ? `${profile.host}:${profile.port}` : "Not configured"} />
      </div>
      <div className="mt-4 flex gap-2">
        <Button size="sm" variant="outline" className="flex-1" onClick={onEdit}><Wrench size={14} className="mr-1" /> Calibrate</Button>
        <Button size="sm" className="flex-1 bg-gradient-primary text-primary-foreground" onClick={testPrint} disabled={sending}>
          {sending ? "Sending…" : hasConnection ? "Test Print (bridge)" : "Test Print (copy)"}
        </Button>
      </div>
    </div>
  );
}

function Stat({ row, v }: { row: string; v: string }) {
  return (
    <div className="flex items-center justify-between rounded-md border bg-surface px-2 py-1.5">
      <span className="text-muted-foreground">{row}</span><span className="font-mono">{v}</span>
    </div>
  );
}

function CalibrationDrawer({ printer, onClose, onSaved }: { printer: PrinterRow; onClose: () => void; onSaved: () => void }) {
  const initial: PrinterProfile & PrinterConnection = (printer.settings as PrinterProfile & PrinterConnection) || {};
  const [presetKey, setPresetKey] = useState<string>("");
  const [darkness, setDarkness] = useState([initial.darkness ?? 8]);
  const [speed, setSpeed] = useState([initial.speed ?? 4]);
  const [gap, setGap] = useState(String(initial.gapMm ?? 3));
  const [bm, setBm] = useState(String(initial.blackMarkMm ?? ""));
  const [dpi, setDpi] = useState(String(initial.dpi ?? 203));
  const [thermalY, setThermalY] = useState(String(initial.thermalOffsetMm ?? 0));
  const [xOff, setXOff] = useState(String(initial.xOffsetMm ?? 0));
  const [bridgeUrl, setBridgeUrl] = useState(initial.bridgeUrl ?? "http://127.0.0.1:9191");
  const [host, setHost] = useState(initial.host ?? "");
  const [port, setPort] = useState(String(initial.port ?? 9100));
  const [busy, setBusy] = useState(false);

  function applyPreset(k: string) {
    setPresetKey(k);
    const p = presetByKey(k); if (!p) return;
    setDarkness([p.darkness ?? 8]); setSpeed([p.speed ?? 4]);
    setGap(String(p.gapMm ?? 3)); setBm(p.blackMarkMm ? String(p.blackMarkMm) : "");
    setDpi(String(p.dpi ?? 203));
    setThermalY(String(p.thermalOffsetMm ?? 0)); setXOff(String(p.xOffsetMm ?? 0));
    toast.success(`Preset ${p.label} loaded`);
  }

  async function save() {
    setBusy(true);
    const profile: PrinterProfile & PrinterConnection & { presetKey?: string } = {
      darkness: darkness[0], speed: speed[0],
      gapMm: Number(gap) || 3,
      blackMarkMm: bm ? Number(bm) : undefined,
      dpi: (Number(dpi) === 300 ? 300 : 203),
      thermalOffsetMm: Number(thermalY) || 0,
      xOffsetMm: Number(xOff) || 0,
      presetKey: presetKey || undefined,
      bridgeUrl: bridgeUrl.trim() || undefined,
      host: host.trim() || undefined,
      port: Number(port) || undefined,
    };
    try {
      await traceMutations.savePrinterSettings(printer.id, { ...profile });
      toast.success("Printer profile saved"); onSaved();
    } catch (e: unknown) { toast.error("Save failed", { description: staffMessage(e) }); }
    finally { setBusy(false); }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-end bg-black/40" onClick={onClose}>
      <div className="h-full w-full max-w-md overflow-y-auto bg-card p-6 shadow-elevated" onClick={e => e.stopPropagation()}>
        <h2 className="text-lg font-semibold">Calibrate · {printer.name}</h2>
        <p className="text-xs text-muted-foreground">{printer.model} · {printer.command_lang}</p>

        <div className="mt-5 space-y-5">
          <div>
            <Label className="mb-1.5 block text-xs">Preset</Label>
            <Select value={presetKey} onValueChange={applyPreset}>
              <SelectTrigger aria-label="Printer preset"><SelectValue placeholder="Pick a printer preset" /></SelectTrigger>
              <SelectContent>{PRINTER_PRESETS.map(p => <SelectItem key={p.key} value={p.key}>{p.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div>
            <div className="mb-1 flex justify-between text-xs"><span className="text-muted-foreground">Darkness</span><span className="font-mono">{darkness[0]}</span></div>
            <Slider label="Print darkness" value={darkness} onValueChange={setDarkness} min={0} max={15} step={1} />
          </div>
          <div>
            <div className="mb-1 flex justify-between text-xs"><span className="text-muted-foreground">Speed (in/s)</span><span className="font-mono">{speed[0]}</span></div>
            <Slider label="Print speed" value={speed} onValueChange={setSpeed} min={1} max={10} step={1} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label className="mb-1.5 block text-xs">Label gap (mm)</Label><Input aria-label="Label gap (mm)" value={gap} onChange={e => setGap(e.target.value)} type="number" step="0.5" min={0} /></div>
            <div><Label className="mb-1.5 block text-xs">Black-mark offset (mm)</Label><Input aria-label="Black-mark offset (mm)" value={bm} onChange={e => setBm(e.target.value)} type="number" step="0.5" min={0} placeholder="optional" /></div>
            <div><Label className="mb-1.5 block text-xs">DPI</Label><Input aria-label="DPI" value={dpi} onChange={e => setDpi(e.target.value)} type="number" /></div>
            <div><Label className="mb-1.5 block text-xs">Thermal Y comp (mm)</Label><Input aria-label="Thermal Y comp (mm)" value={thermalY} onChange={e => setThermalY(e.target.value)} type="number" step="0.1" /></div>
            <div><Label className="mb-1.5 block text-xs">X offset (mm)</Label><Input aria-label="X offset (mm)" value={xOff} onChange={e => setXOff(e.target.value)} type="number" step="0.1" /></div>
          </div>
          <div className="space-y-3 rounded-lg border bg-surface p-3">
            <p className="text-xs font-semibold">Network target (via local print bridge)</p>
            <div>
              <Label className="mb-1.5 block text-xs">Print bridge URL</Label>
              <Input aria-label="Print bridge address" value={bridgeUrl} onChange={e => setBridgeUrl(e.target.value)} placeholder="http://127.0.0.1:9191" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label className="mb-1.5 block text-xs">Printer host/IP</Label><Input aria-label="Printer host or IP" value={host} onChange={e => setHost(e.target.value)} placeholder="192.168.1.50" /></div>
              <div><Label className="mb-1.5 block text-xs">Printer port</Label><Input aria-label="Printer port" value={port} onChange={e => setPort(e.target.value)} type="number" placeholder="9100" /></div>
            </div>
            <p className="text-xs text-muted-foreground">Leave host blank to keep using copy-to-clipboard for this printer.</p>
          </div>
        </div>

        <div className="mt-6 flex gap-2">
          <Button variant="ghost" onClick={onClose} className="flex-1">Cancel</Button>
          <Button onClick={save} disabled={busy} className="flex-1 bg-gradient-primary text-primary-foreground">
            <Save size={14} className="mr-1" /> {busy ? "Saving…" : "Save profile"}
          </Button>
        </div>
      </div>
    </div>
  );
}
