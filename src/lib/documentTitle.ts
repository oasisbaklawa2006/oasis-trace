import { useEffect } from "react";

/** One tab title per screen, so open tabs can be told apart. */
export function useDocumentTitle(screen: string): void {
  useEffect(() => { document.title = `${screen} · Oasis Trace`; }, [screen]);
}
