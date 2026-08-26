import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

type AppRole = "admin" | "staff" | "accountant" | "owner";

/**
 * Legacy fallback admin email.
 *
 * The database role remains the primary authorization mechanism.
 */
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

const AuthContext = createContext<AuthContextValue | undefined>(
  undefined,
);

export function AuthProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [session, setSession] = useState<Session | null>(null);
  const [roles, setRoles] = useState<AppRole[]>([]);
  const [loading, setLoading] = useState(true);

  /**
   * Load roles only after Supabase has a valid authenticated session.
   *
   * We intentionally get the current session immediately before
   * querying user_roles. This prevents a stale/missing JWT from
   * being used during auth state transitions.
   */
  const loadRoles = async (
    userId?: string,
  ): Promise<AppRole[]> => {
    if (!userId) {
      setRoles([]);
      return [];
    }

    try {
      /**
       * Make sure the current Supabase client has the latest
       * authenticated session before querying PostgREST.
       */
      const {
        data: { session: currentSession },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (sessionError) {
        console.error(
          "Unable to get current session:",
          sessionError,
        );
        setRoles([]);
        return [];
      }

      if (
        !currentSession ||
        currentSession.user.id !== userId
      ) {
        console.warn(
          "Session changed before roles could be loaded.",
        );
        setRoles([]);
        return [];
      }

      const { data, error } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", userId);

      if (error) {
        console.error(
          "Failed to load user roles:",
          error,
        );
        setRoles([]);
        return [];
      }

      const loadedRoles = (data ?? [])
        .map((row) => row.role as AppRole)
        .filter(
          (role): role is AppRole =>
            role === "admin" ||
            role === "staff" ||
            role === "accountant" ||
            role === "owner",
        );

      console.log(
        "User ID:",
        userId,
      );

      console.log(
        "Roles:",
        loadedRoles,
      );

      setRoles(loadedRoles);

      return loadedRoles;
    } catch (error) {
      console.error(
        "Unexpected error loading roles:",
        error,
      );

      setRoles([]);
      return [];
    }
  };

  useEffect(() => {
    let mounted = true;

    /**
     * Initial session loading.
     *
     * Load the session first, then load roles.
     */
    const initializeAuth = async () => {
      try {
        const {
          data: { session: initialSession },
          error,
        } = await supabase.auth.getSession();

        if (!mounted) return;

        if (error) {
          console.error(
            "Failed to initialize authentication:",
            error,
          );

          setSession(null);
          setRoles([]);
          setLoading(false);
          return;
        }

        setSession(initialSession);

        if (initialSession?.user?.id) {
          await loadRoles(initialSession.user.id);
        } else {
          setRoles([]);
        }
      } catch (error) {
        console.error(
          "Authentication initialization failed:",
          error,
        );

        if (mounted) {
          setSession(null);
          setRoles([]);
        }
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    };

    initializeAuth();

    /**
     * Listen for authentication changes.
     *
     * IMPORTANT:
     * Do not perform the database role query directly inside
     * the auth callback. Supabase can still be updating its
     * session state at that exact moment.
     */
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(
      (event, newSession) => {
        if (!mounted) return;

        console.log(
          "Auth state changed:",
          event,
        );

        setSession(newSession);
        setLoading(true);

        /**
         * Defer the role query until after the auth callback
         * finishes and Supabase has completed its internal
         * session update.
         */
        setTimeout(async () => {
          if (!mounted) return;

          if (newSession?.user?.id) {
            await loadRoles(newSession.user.id);
          } else {
            setRoles([]);
          }

          if (mounted) {
            setLoading(false);
          }
        }, 0);
      },
    );

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const email = (
    session?.user?.email ?? ""
  ).toLowerCase();

  const isLegacyAdminEmail =
    email === ADMIN_EMAIL.toLowerCase();

  /**
   * Real role-based authorization.
   *
   * Admin is granted through the database role.
   * The legacy email remains supported for the configured
   * legacy admin account.
   */
  const isAdmin =
    roles.includes("admin") ||
    isLegacyAdminEmail;

  /**
   * Authorized users:
   *
   * admin
   * owner
   * staff
   * accountant
   */
  const isAuthorized =
    !!session &&
    (
      isAdmin ||
      roles.includes("owner") ||
      roles.includes("staff") ||
      roles.includes("accountant")
    );

  /**
   * Writing is currently allowed for authenticated,
   * authorized application users.
   */
  const canWrite = isAuthorized;

  const signOut = async () => {
    setRoles([]);
    setSession(null);

    const { error } =
      await supabase.auth.signOut();

    if (error) {
      console.error(
        "Sign out failed:",
        error,
      );
    }
  };

  const refreshRoles = async () => {
    const {
      data: { session: currentSession },
    } = await supabase.auth.getSession();

    if (!currentSession?.user?.id) {
      setRoles([]);
      return;
    }

    setSession(currentSession);

    await loadRoles(
      currentSession.user.id,
    );
  };

  const value: AuthContextValue = {
    session,
    user: session?.user ?? null,
    roles,
    loading,
    isAdmin,
    isAuthorized,
    canWrite,
    signOut,
    refreshRoles,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context =
    useContext(AuthContext);

  if (!context) {
    throw new Error(
      "useAuth must be used within AuthProvider",
    );
  }

  return context;
}