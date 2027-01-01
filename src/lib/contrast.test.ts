import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("src/index.css", "utf8");
function token(block: ":root" | ".dark", name: string): number[] {
  const body = new RegExp(`\\${block === ".dark" ? "." : ""}${block.replace(/^\./, "")}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
  const match = new RegExp(`--${name}:\\s*([\\d.]+)\\s+([\\d.]+)%\\s+([\\d.]+)%`).exec(body);
  if (!match) throw new Error(`no --${name} in ${block}`);
  const [h, s, l] = [Number(match[1]), Number(match[2]) / 100, Number(match[3]) / 100];
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [channel(0), channel(8), channel(4)];
}
const mix = (top: number[], under: number[], alpha: number) => top.map((v, i) => v * alpha + under.at(i)! * (1 - alpha));
const luminance = (rgb: number[]) => rgb
  .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722].at(i)!, 0);
const ratio = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

it.each(["success", "destructive"])("%s text is readable on white, on the page and on its own tint", (name) => {
  const colour = token(":root", name);
  const page = token(":root", "background");
  for (const under of [token(":root", "card"), page]) {
    expect(ratio(colour, under)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(colour, mix(colour, under, 0.2))).toBeGreaterThanOrEqual(4.5);
  }
});

it.each(["success", "destructive", "warning", "muted-foreground"])("%s text is readable on a wall screen", (name) => {
  expect(ratio(token(".dark", name), token(".dark", "background"))).toBeGreaterThanOrEqual(4.5);
});

it("uses the charcoal wall background", () => {
  const [r, g, b] = token(".dark", "background").map((v) => Math.round(v * 255));
  expect([r, g, b]).toEqual([15, 17, 21]);
});
