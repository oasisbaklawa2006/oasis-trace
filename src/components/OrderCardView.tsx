import { STAGE_TEXT, ageLabel, type CartonStage, type OrderCard } from "@/lib/tvBoard";

/** Colour always comes with the stage written out, so it is never the only signal. */
const STAGE_STYLE: Record<CartonStage, { band: string; row: string }> = {
  held: { band: "bg-[#ff8a80]", row: "border-[#ff8a80] bg-[#ff8a80]/15" },
  pack: { band: "bg-[#ffb061]", row: "border-[#ffb061] bg-[#ffb061]/10" },
  packed: { band: "bg-[#f2d472]", row: "border-[#f2d472] bg-[#f2d472]/10" },
  finance: { band: "bg-[#8ec5ff]", row: "border-[#8ec5ff] bg-[#8ec5ff]/10" },
  labelled: { band: "bg-[#6fd8c4]", row: "border-[#6fd8c4] bg-[#6fd8c4]/10" },
  dispatched: { band: "bg-[#9a9488]", row: "border-[#9a9488]/50 text-muted-foreground line-through" },
};

/** Heights here are mirrored by cardHeight() in tvBoard, which decides what fits a column. */
export default function OrderCardView({ card, rows, now }: { card: OrderCard; rows: number; now: Date }) {
  const age = ageLabel(card.since, now);
  const shown = card.cartons.slice(0, rows);
  const hidden = card.cartons.length - shown.length;
  return (
    <article className="flex shrink-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-white/[0.04] shadow-2xl">
      <div className={`${STAGE_STYLE[card.stage].band} px-4 py-2 text-[#0F1115]`}>
        <div className="flex h-8 items-center justify-between gap-2 whitespace-nowrap text-xl font-bold uppercase tracking-wide">
          <span className="truncate">{STAGE_TEXT[card.stage].word}</span>
          {age && <span className="rounded-full bg-[#0F1115]/85 px-3 text-white normal-case">{age}</span>}
        </div>
        <h2 className="truncate text-3xl font-extrabold">{card.orderNo}</h2>
        <p className="truncate text-2xl font-semibold">{card.customer ?? "Customer not recorded"}</p>
        {card.route && <p className="h-7 truncate text-xl">{card.route}</p>}
      </div>
      <p className="h-11 truncate px-4 py-2 text-xl font-semibold">{card.dispatched} of {card.total} cartons dispatched</p>
      <ul className="space-y-1.5 px-3">
        {shown.map((c) => (
          <li key={c.id} className={`flex h-9 items-center justify-between gap-3 rounded-lg border-l-8 px-3 text-xl ${STAGE_STYLE[c.stage].row}`}>
            <span className="truncate font-mono font-semibold">{c.cartonNo}</span>
            <span className="shrink-0">{STAGE_TEXT[c.stage].word}</span>
          </li>
        ))}
      </ul>
      {(hidden > 0 || card.notStarted > 0) && (
        <p className="h-7 truncate px-4 text-xl text-muted-foreground">
          {[hidden > 0 && `+${hidden} more cartons`, card.notStarted > 0 && `${card.notStarted} not packed yet`].filter(Boolean).join(" · ")}
        </p>
      )}
      <p className="m-3 rounded-xl border border-[#b38c4e] bg-[#b38c4e]/15 px-3 py-2 text-xl font-bold text-[#ecd19a]">
        Next: {card.next}
      </p>
    </article>
  );
}
