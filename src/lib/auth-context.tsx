import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { authClient } from "@/lib/auth-client";
import { getAuthorizedSession } from "@/lib/auth.functions";

type AppRole = "admin" | "staff" | "accountant" | "owner";
type AuthSession = NonNullable<ReturnType<typeof authClient.useSession>["data"]>;

type AuthContextValue = {
  session: AuthSession | null;
  user: AuthSession["user"] | null;
  roles: AppRole[];
  loading: boolean;
  isAdmin: boolean;
  isAuthorized: boolean;
  canWrite: boolean;
  signOut: () => Promise<void>;
  refreshRoles: () => Promise<void>;
  refreshSession: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);
const VALID_ROLES = new Set<AppRole>(["admin", "staff", "accountant", "owner"]);

function parseRoles(values: string[]): AppRole[] {
  return values
    .filter((role): role is AppRole => VALID_ROLES.has(role as AppRole))
    .filter((role, index, list) => list.indexOf(role) === index);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const { data: session, isPending, refetch } = authClient.useSession();
  const queryClient = useQueryClient();
  const [verifiedUserId, setVerifiedUserId] = useState<string | null>(null);
  const lastUserId = useRef<string | null>(null);
  const [roles, setRoles] = useState<AppRole[]>([]);
  const [rolesLoading, setRolesLoading] = useState(true);
  const generation = useRef(0);

  const refreshRoles = async () => {
    const currentGeneration = ++generation.current;
    if (!session?.user?.id) {
      setRoles([]);
      setVerifiedUserId(null);
      setRolesLoading(false);
      return;
    }

    setRolesLoading(true);
    try {
      const result = await getAuthorizedSession();
      if (currentGeneration !== generation.current) return;
      if (result.session?.user?.id !== session.user.id) {
        setRoles([]);
        return;
      }
      setRoles(parseRoles(result.roles));
    } catch (error) {
      console.error("Failed to load user roles:", error);
      if (currentGeneration === generation.current) setRoles([]);
    } finally {
      if (currentGeneration === generation.current) {
        setVerifiedUserId(session.user.id);
        setRolesLoading(false);
      }
    }
  };

  useEffect(() => {
    const nextUserId = session?.user?.id ?? null;
    if (lastUserId.current !== nextUserId) {
      queryClient.clear();
      lastUserId.current = nextUserId;
      setRoles([]);
      setVerifiedUserId(null);
    }
    void refreshRoles();
    return () => {
      generation.current += 1;
    };
    // Role lookup is tied to the authenticated user identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id]);

  const signOut = async () => {
    generation.current += 1;
    setRoles([]);
    setVerifiedUserId(null);
    queryClient.clear();
    try {
      const { error } = await authClient.signOut();
      if (error) throw new Error(error.message || "Sign out failed");
      await refetch();
    } catch (error) {
      console.error("Sign out failed:", error);
      await refreshRoles();
    }
  };

  const rolesAreCurrent = !!session?.user?.id && verifiedUserId === session.user.id;
  const currentRoles = rolesAreCurrent ? roles : [];
  const isAdmin = currentRoles.includes("admin");
  const isAuthorized =
    !!session &&
    (isAdmin ||
      currentRoles.includes("owner") ||
      currentRoles.includes("staff") ||
      currentRoles.includes("accountant"));

  const value: AuthContextValue = {
    session,
    user: session?.user ?? null,
    roles: currentRoles,
    loading: isPending || rolesLoading || (!!session && !rolesAreCurrent),
    isAdmin,
    isAuthorized,
    canWrite: isAuthorized,
    signOut,
    refreshRoles,
    refreshSession: async () => { await refetch(); },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}
