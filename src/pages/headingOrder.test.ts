import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// Source order is reading order on these screens. PageHeader renders the page's h1.
const files = ["src/pages", "src/components"].flatMap((dir) =>
  readdirSync(dir).filter((f) => f.endsWith(".tsx") && !f.includes(".test.")).map((f) => join(dir, f)));

it.each(files.filter((f) => f.startsWith("src/pages")))("%s does not skip heading levels", (file) => {
  const levels = [...readFileSync(file, "utf8").matchAll(/<h([1-6])[\s>]|<PageHeader[\s>]/g)].map((m) => Number(m[1] ?? 1));
  let previous = 0;
  for (const level of levels) {
    expect(level - previous).toBeLessThanOrEqual(1);
    previous = level;
  }
  expect(levels.filter((l) => l === 1).length).toBeLessThanOrEqual(1);
});

it("the empty state sits directly under a page title", () => {
  expect(readFileSync("src/components/EmptyState.tsx", "utf8")).toContain("<h2");
});
