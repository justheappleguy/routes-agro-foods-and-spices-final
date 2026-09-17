import {
  createContext,
  useContext,
  useEffect,
  useRef,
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

const ROLE_LOAD_TIMEOUT_MS = 4_000;

type AuthContextValue = {
  session: Session | null;
  user: User | null;
  roles: AppRole[];
  loading: boolean;
  isAdmin: boolean;
  isAuthorized: boolean;
  canWrite: boolean;
  signOut: () => Promise<void>;
  refreshRoles: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const VALID_ROLES = new Set<AppRole>([
  "admin",
  "staff",
  "accountant",
  "owner",
]);

function parseRoles(data: Array<{ role: string | null }> | null | undefined): AppRole[] {
  return (data ?? [])
    .map((row) => row.role)
    .filter((role): role is AppRole => !!role && VALID_ROLES.has(role as AppRole))
    .filter((role, index, list) => list.indexOf(role) === index);
}

/**
 * Keep role loading bounded so a slow/unavailable user_roles request can
 * never leave the whole application stuck on the global loading screen.
 */
async function loadRolesForUser(userId: string): Promise<AppRole[]> {
  try {
    const query = (async () => {
      const { data, error } = await (supabase.from("user_roles") as any)
        .select("role")
        .eq("user_id", userId)
        .limit(10);

      if (error) {
        console.error("Failed to load user roles:", error);
        return [] as AppRole[];
      }

      return parseRoles(data as Array<{ role: string | null }> | null | undefined);
    })();

    const timeout = new Promise<AppRole[]>((resolve) => {
      window.setTimeout(() => {
        console.warn(
          `Role lookup exceeded ${ROLE_LOAD_TIMEOUT_MS}ms; continuing without waiting.`,
        );
        resolve([]);
      }, ROLE_LOAD_TIMEOUT_MS);
    });

    return await Promise.race([query, timeout]);
  } catch (error) {
    console.error("Unexpected error loading roles:", error);
    return [];
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [roles, setRoles] = useState<AppRole[]>([]);
  const [loading, setLoading] = useState(true);
  const mountedRef = useRef(true);
  const roleLoadGeneration = useRef(0);

  useEffect(() => {
    mountedRef.current = true;

    const applyRoles = async (userId: string, generation: number) => {
      const loadedRoles = await loadRolesForUser(userId);

      if (!mountedRef.current || generation !== roleLoadGeneration.current) {
        return;
      }

      setRoles(loadedRoles);
    };

    const initializeAuth = async () => {
      try {
        // One session lookup only. The old implementation called getSession()
        // again inside loadRoles(), doubling the bootstrap auth round-trip.
        const {
          data: { session: initialSession },
          error,
        } = await supabase.auth.getSession();

        if (!mountedRef.current) return;

        if (error) {
          console.error("Failed to initialize authentication:", error);
          setSession(null);
          setRoles([]);
          return;
        }

        setSession(initialSession);

        if (initialSession?.user?.id) {
          roleLoadGeneration.current += 1;
          const generation = roleLoadGeneration.current;
          await applyRoles(initialSession.user.id, generation);
        } else {
          setRoles([]);
        }
      } catch (error) {
        console.error("Authentication initialization failed:", error);

        if (mountedRef.current) {
          setSession(null);
          setRoles([]);
        }
      } finally {
        if (mountedRef.current) {
          setLoading(false);
        }
      }
    };

    void initializeAuth();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (!mountedRef.current) return;

      // TOKEN_REFRESHED / INITIAL_SESSION should not block the entire UI.
      // They only update the in-memory session.
      if (event === "TOKEN_REFRESHED" || event === "INITIAL_SESSION") {
        setSession(newSession);
        return;
      }

      setSession(newSession);

      if (event === "SIGNED_OUT") {
        roleLoadGeneration.current += 1;
        setRoles([]);
        setLoading(false);
        return;
      }

      if (
        event === "SIGNED_IN" ||
        event === "USER_UPDATED" ||
        event === "PASSWORD_RECOVERY"
      ) {
        roleLoadGeneration.current += 1;
        const generation = roleLoadGeneration.current;
        const userId = newSession?.user?.id;

        if (!userId) {
          setRoles([]);
          setLoading(false);
          return;
        }

        // Defer the role request until Supabase finishes its auth callback.
        const timer = window.setTimeout(async () => {
          await applyRoles(userId, generation);
          if (mountedRef.current && generation === roleLoadGeneration.current) {
            setLoading(false);
          }
        }, 0);

        // Store a cleanup handle on the window object is unnecessary; React
        // cleanup below covers the subscription and mountedRef prevents stale
        // state updates. This timer is intentionally tiny (0ms).
        void timer;
      }
    });

    return () => {
      mountedRef.current = false;
      roleLoadGeneration.current += 1;
      subscription.unsubscribe();
    };
  }, []);

  const email = (session?.user?.email ?? "").toLowerCase();
  const isLegacyAdminEmail = email === ADMIN_EMAIL.toLowerCase();

  const isAdmin = roles.includes("admin") || isLegacyAdminEmail;

  const isAuthorized =
    !!session &&
    (
      isAdmin ||
      roles.includes("owner") ||
      roles.includes("staff") ||
      roles.includes("accountant")
    );

  const canWrite = isAuthorized;

  const signOut = async () => {
    roleLoadGeneration.current += 1;
    setRoles([]);
    setSession(null);
    setLoading(false);

    const { error } = await supabase.auth.signOut();

    if (error) {
      console.error("Sign out failed:", error);
    }
  };

  const refreshRoles = async () => {
    const {
      data: { session: currentSession },
    } = await supabase.auth.getSession();

    if (!mountedRef.current) return;

    if (!currentSession?.user?.id) {
      roleLoadGeneration.current += 1;
      setRoles([]);
      setSession(null);
      return;
    }

    setSession(currentSession);

    roleLoadGeneration.current += 1;
    const generation = roleLoadGeneration.current;
    const loadedRoles = await loadRolesForUser(currentSession.user.id);

    if (!mountedRef.current || generation !== roleLoadGeneration.current) {
      return;
    }

    setRoles(loadedRoles);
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

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error("useAuth must be used within AuthProvider");
  }

  return context;
}
