import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AuthGate, { misconfiguredProductionAuthMessage } from "./AuthGate";

const authState = vi.hoisted(() => ({
  session: null as { user: { id: string } } | null,
  ready: true,
}));

vi.mock("@/lib/auth", () => ({
  useAuthSession: () => authState,
}));

const supabaseState = vi.hoisted(() => ({ configured: true }));
vi.mock("@/lib/supabase", () => ({
  get supabaseConfigured() {
    return supabaseState.configured;
  },
}));

vi.mock("@/pages/Login", () => ({
  default: () => <div>Login screen</div>,
}));

afterEach(() => {
  authState.session = null;
  authState.ready = true;
  supabaseState.configured = true;
  vi.unstubAllEnvs();
});

describe("AuthGate", () => {
  it("blocks production builds when Supabase env vars are missing", () => {
    vi.stubEnv("PROD", true);
    supabaseState.configured = false;
    render(
      <AuthGate>
        <div>App body</div>
      </AuthGate>,
    );
    expect(screen.getByTestId("auth-misconfigured")).toBeInTheDocument();
    expect(screen.getByText(misconfiguredProductionAuthMessage())).toBeInTheDocument();
    expect(screen.queryByText("App body")).not.toBeInTheDocument();
  });

  it("allows local dev without Supabase configuration", () => {
    vi.stubEnv("PROD", false);
    supabaseState.configured = false;
    render(
      <AuthGate>
        <div>Demo app</div>
      </AuthGate>,
    );
    expect(screen.getByText("Demo app")).toBeInTheDocument();
  });

  it("requires login when Supabase is configured but session is absent", () => {
    supabaseState.configured = true;
    authState.session = null;
    render(
      <AuthGate>
        <div>Protected</div>
      </AuthGate>,
    );
    expect(screen.getByText("Login screen")).toBeInTheDocument();
  });
});