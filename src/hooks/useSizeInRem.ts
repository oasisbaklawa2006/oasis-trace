import { useCallback, useEffect, useState } from "react";

export interface RemSize {
  width: number;
  height: number;
}

/**
 * Size of an element in root-font units, re-read when the window changes.
 * Gives `fallback` until there is something measurable. Pass a constant fallback.
 */
export function useSizeInRem(fallback: RemSize) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [size, setSize] = useState(fallback);
  const ref = useCallback((node: HTMLElement | null) => {
    setElement(node);
  }, []);

  useEffect(() => {
    if (!element) return;
    const measure = () => {
      const font = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const { clientWidth, clientHeight } = element;
      setSize((previous) => {
        const next = clientHeight > 0 ? { width: clientWidth / font, height: clientHeight / font } : fallback;
        return next.width === previous.width && next.height === previous.height ? previous : next;
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [element, fallback]);

  return [ref, size] as const;
}
