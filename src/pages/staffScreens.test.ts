import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const sources = Object.entries(
  import.meta.glob<string>(["./*.tsx", "../components/*.tsx", "!./*.test.tsx", "!../components/*.test.tsx"], {
    query: "?raw", import: "default", eager: true,
  }),
);
const css = readFileSync("src/index.css", "utf8");
const shown = (source: string) => source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");

// The label preview and barcode are drawn at label size, not screen size.
const screens = sources.filter(([file]) => !/(LabelPreview|Barcode)\.tsx$/.test(file));

it.each(screens)("%s has no text under 12px", (_file, source) => {
  expect(source.match(/text-\[(\d|1[01])px\]/g)).toBeNull();
});

/** Opening tags of form controls, read to their closing bracket even when a prop holds `=>`. */
function controls(source: string): string[] {
  return [...source.matchAll(/<(Input|Textarea|SelectTrigger|Switch)\b/g)].map((match) => {
    let depth = 0;
    let end = match.index;
    for (; end < source.length; end++) {
      const char = source.charAt(end);
      if (char === "{") depth++;
      else if (char === "}") depth--;
      else if (char === ">" && depth === 0) break;
    }
    return source.slice(match.index, end + 1);
  });
}

it.each(sources)("%s names every form field", (_file, source) => {
  expect(controls(source).filter((tag) => !/\s(aria-label|id)=/.test(tag))).toEqual([]);
});

it.each(sources)("%s shows no developer words", (_file, source) => {
  const words = /VITE_|Supabase (?!Configured)|JWT|ols_roles|Idempotency key|Schema prefix|Migration file|local stub|embedding policy|Surface policy|Route not available|Physical device UAT|by Core|external_ref|dispatch_gate payload|identity payload|Legacy(?=[ /])|on this surface|phase 2/g;
  expect(shown(source).match(words)).toBeNull();
});

it.each(sources)("%s names every icon button and slider", (_file, source) => {
  const iconOnly = [...source.matchAll(/<Button\b((?:[^>]|=>)*?)>\s*(?:<[A-Z]\w* [^<>]*\/>|\{[^{}"]*<[A-Z]\w* [^{}"]*\})\s*<\/Button>/g)];
  expect(iconOnly.filter((m) => !/aria-label=/.test(m[1])).map((m) => m[0])).toEqual([]);
  expect([...source.matchAll(/<Slider\b[^\n]*/g)].filter((m) => !/label=/.test(m[0])).map((m) => m[0])).toEqual([]);
});

it("keeps digits the same width everywhere", () => {
  expect(css).toMatch(/body\s*\{[^}]*tabular-nums/);
});
