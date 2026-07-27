import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth-context";
import { AppShell } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { RoutesLogo } from "@/components/brand/Logo";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const { session, loading, isAuthorized } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen grid place-items-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <RoutesLogo size={72} className="animate-pulse" />
          <div className="text-xs uppercase tracking-widest text-muted-foreground">Loading…</div>
        </div>
      </div>
    );
  }

  if (!session) return <Navigate to="/auth" replace />;

  // Signed in but not an authorized admin — block access and sign out.
  if (!isAuthorized) {
    return (
      <div className="min-h-screen grid place-items-center bg-background px-4">
        <div className="max-w-md text-center space-y-4">
          <RoutesLogo size={72} className="mx-auto" />
          <h1 className="text-xl font-semibold">Access restricted</h1>
          <p className="text-sm text-muted-foreground">
            The signed-in account is not authorized to use this application.
            Please use an account with admin access.
          </p>
          <Button
            onClick={async () => { await supabase.auth.signOut(); window.location.href = "/auth"; }}
          >
            Sign out
          </Button>
        </div>
      </div>
    );
  }

  return <AppShell />;
}
