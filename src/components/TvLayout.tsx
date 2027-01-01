import { useEffect, useLayoutEffect, useState } from "react";
import { Outlet } from "react-router-dom";
import { subscribeMode, subscribeOnline } from "@/lib/data";

/**
 * Wall screen frame: no sidebar, dark, exactly one screen high. The root font grows with
 * the panel (16px up to 1920x1080, 32px at 4K) so text-xl is never below 20px.
 */
export default function TvLayout() {
  const [online, setOnline] = useState(true);
  const [readFailed, setReadFailed] = useState(false);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.add("tv-root");
    return () => { root.classList.remove("tv-root"); };
  }, []);

  useEffect(() => {
    const stopOnline = subscribeOnline(setOnline);
    const stopMode = subscribeMode((mode) => {
      setReadFailed(mode === "error");
    });
    return () => {
      stopOnline();
      stopMode();
    };
  }, []);

  return (
    <div className="dark flex h-screen flex-col overflow-hidden bg-background text-xl tabular-nums text-foreground">
      {(!online || readFailed) && (
        <div role="alert" className="shrink-0 bg-destructive px-6 py-2 text-center text-xl font-bold text-destructive-foreground">
          Not updating — {online ? "the latest data could not be read" : "connection lost"}. What you see may be out of date.
        </div>
      )}
      <div className="min-h-0 flex-1">
        <Outlet />
      </div>
    </div>
  );
}
