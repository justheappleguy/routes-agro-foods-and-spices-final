import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  LayoutDashboard, ShoppingCart, Users, Droplets, ClipboardList,
  LogOut, Menu, X, Sun, Moon, Scissors, Wallet, History,
  Warehouse, Archive, Boxes, ChevronDown,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { useTheme } from "@/lib/theme";
import { useIsMobile } from "@/hooks/use-mobile";
import { Button } from "@/components/ui/button";
import { RoutesLogo } from "@/components/brand/Logo";
import { ActionAnimationProvider } from "@/components/ui/action-animation";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import appleGuyLogo from "@/assets/just-the-apple-guy.png";


type NavItem = { to: string; label: string; icon: typeof LayoutDashboard; exact?: boolean; tone: string };

const NAV: NavItem[] = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, exact: true, tone: "text-brand" },
  { to: "/purchase", label: "Collection Entry", icon: ShoppingCart, tone: "text-accent-teal" },
  { to: "/drying", label: "Drying & Polishing", icon: Droplets, tone: "text-accent-sky" },
  { to: "/history", label: "Collection and Dispatch", icon: ClipboardList, tone: "text-accent-violet" },
  { to: "/sorting", label: "Sorting & Grading", icon: Scissors, tone: "text-accent-rose" },
  { to: "/warehousing", label: "Warehousing", icon: Warehouse, tone: "text-accent-amber" },
  { to: "/warehouse-stock", label: "Godown Stock Summary", icon: Boxes, tone: "text-accent-orange" },
  { to: "/payments", label: "Payments", icon: Wallet, tone: "text-accent-lime" },
  { to: "/sacks", label: "Sack Summary", icon: Boxes, tone: "text-accent-teal" },
  { to: "/farmers", label: "Farmers", icon: Users, tone: "text-accent-violet" },
];


const HISTORY_NAV: NavItem[] = [
  { to: "/sorting-history", label: "Sorting & Grading History", icon: History, tone: "text-accent-rose" },
  { to: "/warehouse-history", label: "Warehousing History", icon: Archive, tone: "text-accent-amber" },
];


export function AppShell() {
  const { signOut } = useAuth();
  const { theme, toggle: toggleTheme } = useTheme();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(true);
  const isMobile = useIsMobile();

  useEffect(() => {
    if (mobileOpen) document.body.style.overflow = "hidden";
    else document.body.style.overflow = "";
    return () => { document.body.style.overflow = ""; };
  }, [mobileOpen]);


  const handleSignOut = async () => {
    await signOut();
    navigate({ to: "/auth", replace: true });
  };

  // Sidebar is compact by default (76px) and expands to 260px on hover
  const expanded = hovered;

  const renderItem = (item: NavItem) => {
    const active = item.exact ? pathname === item.to : pathname.startsWith(item.to);
    const Icon = item.icon;
    const link = (
      <Link
        key={item.to}
        to={item.to as string}
        onClick={() => setMobileOpen(false)}
        className={cn(
          "group relative flex items-center rounded-lg text-sm font-medium transition-colors duration-200",
          "h-10 px-3 gap-3",
          active
            ? "bg-primary/10 text-primary"
            : "text-sidebar-foreground/75 hover:bg-muted hover:text-sidebar-foreground",
          !expanded && "lg:justify-center lg:px-0 lg:gap-0",
        )}
      >
        {active && (
          <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-primary" />
        )}
        <Icon className={cn("size-[18px] shrink-0 transition-colors", item.tone, active && "text-primary")} />
        <span className={cn(
          "truncate transition-opacity duration-200",
          !expanded && "lg:opacity-0 lg:w-0 lg:overflow-hidden",
        )}>{item.label}</span>
      </Link>
    );
    return !expanded && !isMobile ? (
      <Tooltip key={item.to}>
        <TooltipTrigger asChild>{link}</TooltipTrigger>
        <TooltipContent side="right" className="font-medium">{item.label}</TooltipContent>
      </Tooltip>
    ) : link;
  };


  return (
    <TooltipProvider delayDuration={150}>
      <div className="relative flex min-h-screen w-full bg-background text-foreground">
        {/* mobile scrim */}
        {mobileOpen && (
          <div
            className="fixed inset-0 z-30 bg-black/40 lg:hidden"
            onClick={() => setMobileOpen(false)}
          />
        )}

        {/* Sidebar */}
        <aside
          onMouseEnter={() => !isMobile && setHovered(true)}
          onMouseLeave={() => !isMobile && setHovered(false)}

          className={cn(
            "fixed inset-y-0 left-0 z-40 flex flex-col shrink-0",
            "transition-[width] duration-300 ease-out",
            "w-[260px] lg:static",
            expanded ? "lg:w-[260px]" : "lg:w-[76px]",
            mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0",
            "bg-sidebar border-r border-sidebar-border",
          )}
        >
          {/* Header */}
          <div className={cn(
            "flex items-center gap-3 px-4 h-16 border-b border-sidebar-border overflow-hidden",
            !expanded && "lg:justify-center lg:px-2",
          )}>
            <div className="size-10 rounded-xl bg-card grid place-items-center shrink-0 p-1 border border-border">
              <RoutesLogo size={32} />
            </div>
            <div className={cn(
              "flex flex-col leading-tight min-w-0 transition-opacity duration-200",
              !expanded && "lg:opacity-0 lg:pointer-events-none",
            )}>
              <span
                className="font-semibold tracking-wide text-sidebar-foreground truncate text-sm"
                style={{ letterSpacing: "0.06em" }}
              >
                Routes  Agro  Foods  &  Spices
              </span>
              <span className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mt-0.5">
                Operations
              </span>
            </div>
            <button
              className="lg:hidden ml-auto inline-flex size-8 items-center justify-center rounded-lg border border-border bg-card hover:bg-muted"
              onClick={() => setMobileOpen(false)}
              aria-label="Close menu"
            >
              <X className="size-4" />
            </button>
          </div>

          {/* Nav */}
          <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto overflow-x-hidden">
            {NAV.map(renderItem)}

            <div className="pt-4">
              <button
                type="button"
                onClick={() => setHistoryOpen((o) => !o)}
                className={cn(
                  "w-full flex items-center rounded-lg h-10 px-3 gap-3 text-sm font-medium transition-colors",
                  "text-sidebar-foreground/75 hover:bg-muted hover:text-sidebar-foreground",
                  !expanded && "lg:justify-center lg:px-0 lg:gap-0",
                )}
                aria-expanded={historyOpen}
              >
                <History className="size-[18px] shrink-0 text-accent-violet" />
                <span className={cn(
                  "truncate transition-opacity duration-200",
                  !expanded && "lg:opacity-0 lg:w-0 lg:overflow-hidden",
                )}>History</span>
                <ChevronDown className={cn(
                  "size-4 ml-auto shrink-0 transition-transform duration-200",
                  historyOpen && "rotate-180",
                  !expanded && "lg:hidden",
                )} />
              </button>
              {historyOpen && (
                <div className={cn("space-y-1 mt-1", expanded && "lg:pl-3")}>{HISTORY_NAV.map(renderItem)}</div>
              )}
            </div>
          </nav>


        </aside>

        {/* Main */}
        <main className="flex-1 flex flex-col min-w-0">
          <header className="h-14 sticky top-0 z-30 flex items-center justify-between px-4 md:px-6 gap-3 border-b border-border bg-card">
            <div className="flex items-center gap-3 min-w-0">
              <button
                className="lg:hidden inline-flex size-9 items-center justify-center rounded-lg border border-border bg-card hover:bg-muted shrink-0"
                onClick={() => setMobileOpen((o) => !o)}
                aria-label="Toggle menu"
              >
                {mobileOpen ? <X className="size-4" /> : <Menu className="size-4" />}
              </button>
              <div className="text-xs text-muted-foreground uppercase tracking-widest truncate">
                Routes Operations
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button size="icon" variant="ghost" onClick={toggleTheme} aria-label="Toggle theme">
                {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
              </Button>
              <Button onClick={handleSignOut} size="sm" variant="outline">
                <LogOut className="size-4 mr-1.5" />
                <span className="hidden sm:inline">Sign out</span>
              </Button>
            </div>
          </header>

          <div className="flex-1 min-w-0 p-4 md:p-8">
            <ActionAnimationProvider>
              <Outlet />
            </ActionAnimationProvider>
          </div>

          <footer className="border-t border-border bg-card/50 px-4 md:px-6 py-4">
            <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-muted-foreground">
              <span>Developed by</span>
              <span className="font-medium text-foreground">Preejith Mohan</span>
              <span className="opacity-50">|</span>
              <img
               src={appleGuyLogo}
               alt="Just The Apple Guy"
               className="h-6 w-auto object-contain"
               loading="lazy"
               />             
            </div>
          </footer>
        </main>
      </div>
    </TooltipProvider>
  );
}
