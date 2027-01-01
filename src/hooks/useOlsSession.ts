import { useEffect, useState } from "react";
import { useAuthSession } from "@/lib/auth";
import { canApproveReprint, canSubmitCentralScan, ensureRoles, olsRolesKnown, resolveOlsRoles } from "@/lib/roles";

/** Auth session + OLS role helpers for UI gates. */
export function useOlsSession() {
  const { session, ready } = useAuthSession();
  const [loaded, setLoaded] = useState<string>();
  useEffect(() => {
    void ensureRoles(session).then(() => {
      setLoaded(session?.user?.id);
    });
  }, [session]);
  return {
    session,
    ready,
    roles: resolveOlsRoles(session),
    rolesKnown: olsRolesKnown(session),
    /** Core has been asked; if the roles are still unknown the lookup failed. */
    rolesSettled: !!session && loaded === session.user.id,
    canSubmitCentral: canSubmitCentralScan(session),
    canApproveReprint: canApproveReprint(session),
  };
}
