import { Link, Outlet, useLocation } from "react-router-dom";
import { Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDeviceSurface } from "@/context/DeviceSurfaceContext";
import { runtimeRouteAccessForSurface } from "@/lib/deviceSurfaceRuntimePolicy";
import { useOlsSession } from "@/hooks/useOlsSession";
import { canOpenScreen } from "@/lib/screenAccess";
import { supabaseConfigured } from "@/lib/supabase";

/** Renders a screen only for the roles that work on it. Demo mode has no sign-in, so no roles. */
export default function RoleRouteGuard() {
  const { roles, rolesKnown, rolesSettled } = useOlsSession();
  const { pathname } = useLocation();
  const { surface } = useDeviceSurface();
  const wallScreens = roles.includes("display") && runtimeRouteAccessForSurface("/tv/gate", surface).allowed;

  if (!supabaseConfigured || canOpenScreen(roles, pathname)) return <Outlet />;

  if (!rolesKnown && !rolesSettled) {
    return (
      <div className="flex justify-center p-10">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="ols-card mx-auto my-10 flex max-w-xl flex-col items-center gap-4 p-8 text-center">
      <Lock size={48} className="text-muted-foreground" />
      <h1 className="text-xl font-semibold">
        {rolesKnown ? "Your role cannot open this screen" : "Could not check your access"}
      </h1>
      <p className="text-sm text-muted-foreground">
        {rolesKnown ? "Ask an administrator if you need it for your work." : "Check the connection, then try again."}
      </p>
      {rolesKnown && wallScreens && (
        <div className="flex flex-wrap justify-center gap-2">
          <Button asChild><Link to="/tv/gate">Open Gate TV</Link></Button>
          <Button asChild variant="outline"><Link to="/tv/dispatch">Open Dispatch TV</Link></Button>
        </div>
      )}
      {!rolesKnown ? (
        <Button
          onClick={() => {
            window.location.reload();
          }}
        >
          Try again
        </Button>
      ) : canOpenScreen(roles, "/") && (
        <Button asChild><Link to="/">Open Dashboard</Link></Button>
      )}
    </div>
  );
}
