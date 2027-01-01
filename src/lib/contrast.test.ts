import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("src/index.css", "utf8");
function token(block: ":root" | ".dark", name: string): number[] {
  const body = css.split(`${block} {`).at(1)?.split("}").at(0) ?? "";
  const line = body.split("\n").find((text) => text.trim().startsWith(`--${name}:`));
  const match = /:\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%/.exec(line ?? "");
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

const hex = (rgb: number[]) => `#${rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;

// The values shared with the Buyer app.
it.each([
  ["background", "#fbf9f6"], ["card", "#ffffff"], ["foreground", "#28231c"], ["muted-foreground", "#685f54"],
  ["border", "#ded2c1"], ["primary", "#5a3e2b"], ["accent", "#b38c4e"], ["accent-text", "#7a5a17"],
  ["destructive", "#a33a32"], ["success", "#39744f"],
])("uses the shared %s colour", (name, value) => {
  expect(hex(token(":root", name))).toBe(value);
});

it.each(["success", "destructive", "accent-text", "muted-foreground"])("%s text is readable on white, on the page and on a light tint", (name) => {
  const colour = token(":root", name);
  for (const under of [token(":root", "card"), token(":root", "background")]) {
    expect(ratio(colour, under)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(colour, mix(colour, under, 0.1))).toBeGreaterThanOrEqual(4.5);
  }
});

it("never puts a success tint darker than 10% behind success text", () => {
  const sources = Object.values(import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.tsx"], { query: "?raw", import: "default", eager: true }));
  expect(sources.flatMap((source) => source.match(/bg-success\/(1[1-9]|[2-9]\d)[^"]*text-success/g) ?? [])).toEqual([]);
});

it("never uses the gold line colour, or a stock palette colour, for text", () => {
  const sources = Object.values(import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.tsx", "!../components/ui/*"], { query: "?raw", import: "default", eager: true }));
  expect(sources.flatMap((source) => source.match(/text-(accent(?![-\w])|(emerald|red|amber|pink|rose)-\d+)/g) ?? [])).toEqual([]);
});

it.each(["success", "destructive", "warning", "muted-foreground"])("%s text is readable on a wall screen", (name) => {
  expect(ratio(token(".dark", name), token(".dark", "background"))).toBeGreaterThanOrEqual(4.5);
});

it("uses the charcoal wall background", () => {
  const [r, g, b] = token(".dark", "background").map((v) => Math.round(v * 255));
  expect([r, g, b]).toEqual([15, 17, 21]);
});
