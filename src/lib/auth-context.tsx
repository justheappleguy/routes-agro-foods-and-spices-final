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
  const [roles, setRoles] = useState<AppRole[]>([]);
  const [rolesLoading, setRolesLoading] = useState(true);
  const generation = useRef(0);
  const qc=useQueryClient();
  const previousUser=useRef<string|null|undefined>(undefined);
  useEffect(()=>{
    if(isPending)return;
    const id=session?.user?.id??null;
    if(previousUser.current!==undefined&&previousUser.current!==id){qc.clear();setRoles([]);}
    previousUser.current=id;
  },[session?.user?.id,isPending,qc]);

  const refreshRoles = async () => {
    const currentGeneration = ++generation.current;
    if (!session?.user?.id) {
      setRoles([]);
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
      if (currentGeneration === generation.current) setRolesLoading(false);
    }
  };

  useEffect(() => {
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
    qc.clear();
    const { error } = await authClient.signOut();
    if (error) console.error("Sign out failed:", error);
    await refetch();
  };

  const rolesMatchCurrentUser = previousUser.current === (session?.user?.id ?? null);
  const isAdmin = rolesMatchCurrentUser && roles.includes("admin");
  const isAuthorized =
    !!session && rolesMatchCurrentUser &&
    (isAdmin ||
      roles.includes("owner") ||
      roles.includes("staff") ||
      roles.includes("accountant"));

  const value: AuthContextValue = {
    session,
    user: session?.user ?? null,
    roles,
    loading: isPending || rolesLoading || (!!session && !rolesMatchCurrentUser),
    isAdmin,
    isAuthorized,
    canWrite: isAuthorized,
    signOut,
    refreshRoles,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}
