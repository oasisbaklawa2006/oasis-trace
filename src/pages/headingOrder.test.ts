import { expect, it } from "vitest";

// Source order is reading order on these screens. PageHeader renders the page's h1.
const pages = Object.entries(
  import.meta.glob<string>(["./*.tsx", "!./*.test.tsx"], { query: "?raw", import: "default", eager: true }),
);
const emptyState = Object.values(
  import.meta.glob<string>("../components/EmptyState.tsx", { query: "?raw", import: "default", eager: true }),
);

it.each(pages)("%s does not skip heading levels", (_file, source) => {
  const levels = [...source.matchAll(/<h([1-6])[\s>]|<PageHeader[\s>]/g)].map((m) => Number(m.at(1) || 1));
  let previous = 0;
  for (const level of levels) {
    expect(level - previous).toBeLessThanOrEqual(1);
    previous = level;
  }
  expect(levels.filter((l) => l === 1).length).toBeLessThanOrEqual(1);
});

it("the empty state sits directly under a page title", () => {
  expect(emptyState.join("")).toMatch(/<h2\b/);
});
