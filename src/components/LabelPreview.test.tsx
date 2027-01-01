import { render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LabelPreview } from "./LabelPreview";
import { mmToPx } from "@/lib/labelGeometry";

const width = (px: number) => vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(px);
afterEach(() => vi.restoreAllMocks());
const parts = (c: HTMLElement) => {
  const fit = c.querySelector<HTMLElement>("[data-label-fit]")!;
  return { fit, sheet: fit.firstElementChild as HTMLElement };
};

it("shrinks to the card it sits in", () => {
  width(300);
  const { sheet, fit } = parts(render(<LabelPreview widthMm={100} heightMm={75} />).container);
  const ratio = 300 / mmToPx(100, 2);
  expect(sheet.style.transform).toBe(`scale(${ratio})`);
  expect(parseFloat(fit.style.height)).toBeCloseTo(mmToPx(75, 2) * ratio, 1);
});

it("never enlarges a label that already fits", () => {
  width(5000);
  const { sheet } = parts(render(<LabelPreview widthMm={100} heightMm={75} />).container);
  expect(sheet.style.transform).toBe("scale(1)");
});

it("fits the turned label when rotated a quarter", () => {
  width(300);
  const { sheet } = parts(render(<LabelPreview widthMm={50} heightMm={100} rotation={90} />).container);
  expect(sheet.style.transform).toBe(`translate(-50%, -50%) scale(${Math.min(1, 300 / mmToPx(100, 2))}) rotate(90deg)`);
});
