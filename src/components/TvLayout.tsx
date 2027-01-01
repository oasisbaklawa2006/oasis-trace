import { useLayoutEffect } from "react";
import { Outlet } from "react-router-dom";

/**
 * Wall screen frame: no sidebar, dark, exactly one screen high. The root font grows with
 * the panel (16px up to 1920x1080, 32px at 4K) so text-xl is never below 20px.
 */
export default function TvLayout() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.add("tv-root");
    return () => { root.classList.remove("tv-root"); };
  }, []);

  return (
    <div className="dark h-screen overflow-hidden bg-background text-xl tabular-nums text-foreground">
      <Outlet />
    </div>
  );
}
