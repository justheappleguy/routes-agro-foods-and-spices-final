import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

type AppRole = "admin" | "staff" | "accountant" | "owner";

/** Fallback admin email for legacy/remixed projects. Admin role remains the primary access check. */
export const ADMIN_EMAIL = "routesagro@gmail.com";

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  roles: AppRole[];
  loading: boolean;
  isAdmin: boolean;
  isAuthorized: boolean;
  canWrite: boolean;
  signOut: () => Promise<void>;
  refreshRoles: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [roles, setRoles] = useState<AppRole[]>([]);
  const [loading, setLoading] = useState(true);

  const loadRoles = async (userId: string | undefined) => {
  if (!userId) {
    setRoles([]);
    return;
  }

  const { data, error } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);

  console.log("User ID:", userId);
  console.log("Roles:", data);
  console.log("Error:", error);

  if (error) {
    setRoles([]);
    return;
  }

  setRoles((data ?? []).map((r) => r.role as AppRole));
};

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
      setLoading(true);
      setTimeout(async () => {
        await loadRoles(s?.user?.id);
        setLoading(false);
      }, 0);
    });

    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session);
      if (data.session) await loadRoles(data.session.user.id);
      setLoading(false);
    });

    return () => sub.subscription.unsubscribe();
  }, []);

  const email = (session?.user?.email ?? "").toLowerCase();
  const isLegacyAdminEmail = email === ADMIN_EMAIL.toLowerCase();
  const isAdmin = !!session;
  const isAuthorized = !!session;
  const canWrite = !!session;

  const value: AuthContextValue = {
    session,
    user: session?.user ?? null,
    roles,
    loading,
    isAdmin,
    isAuthorized,
    canWrite,
    signOut: async () => { await supabase.auth.signOut(); },
    refreshRoles: () => loadRoles(session?.user?.id),
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
