import { useEffect, useState } from "react";
import { useAuthSession } from "@/lib/auth";
import { canApproveReprint, canSubmitCentralScan, ensureRoles, resolveOlsRoles } from "@/lib/roles";

/** Auth session + OLS role helpers for UI gates. */
export function useOlsSession() {
  const { session, ready } = useAuthSession();
  const [, setLoaded] = useState<string>();
  useEffect(() => {
    void ensureRoles(session).then(() => {
      setLoaded(session?.user?.id);
    });
  }, [session]);
  return {
    session,
    ready,
    roles: resolveOlsRoles(session),
    canSubmitCentral: canSubmitCentralScan(session),
    canApproveReprint: canApproveReprint(session),
  };
}
