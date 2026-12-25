import { ReactNode } from "react";
import { useAuthSession } from "@/lib/auth";
import { supabaseConfigured } from "@/lib/supabase";
import Login from "@/pages/Login";
import { Loader2 } from "lucide-react";

export function misconfiguredProductionAuthMessage(): string {
  return "Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY before deploying this app.";
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const { session, ready } = useAuthSession();

  const isProductionBuild = Boolean(import.meta.env.PROD);

  if (!supabaseConfigured) {
    if (isProductionBuild) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-background p-6">
          <input type="hidden" aria-hidden data-testid="auth-misconfigured" value="1" />
          <div className="ols-card max-w-md p-6 text-center text-sm text-destructive">
            <p className="font-semibold">Authentication unavailable</p>
            <p className="mt-2 text-muted-foreground">{misconfiguredProductionAuthMessage()}</p>
          </div>
        </div>
      );
    }
    // Local dev fallback: demo data without env vars.
    return <>{children}</>;
  }

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!session) return <Login />;
  return <>{children}</>;
}
