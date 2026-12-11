import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  LayoutDashboard, ShoppingCart, Users, Droplets,
  LogOut, Menu, X, Sun, Moon, Scissors, Wallet, History, ClipboardList,
  Warehouse, Archive, Boxes, PanelLeftClose, PanelLeft, ChevronDown, Sparkles,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { prefetchRoutesPage } from "@/lib/page-prefetch";
import { useAuth } from "@/lib/auth-context";
import { useTheme } from "@/lib/theme";
import { useIsMobile } from "@/hooks/use-mobile";
import { Button } from "@/components/ui/button";
import { RoutesLogo } from "@/components/brand/Logo";
import { ActionAnimationProvider } from "@/components/ui/action-animation";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { BrandFooter } from "@/components/brand/BrandFooter";

type NavItem = { to: string; label: string; icon: typeof LayoutDashboard; exact?: boolean };
type NavSection = { title: string; items: NavItem[]; collapsible?: boolean };

const SECTIONS: NavSection[] = [
  {
    title: "Operations",
    items: [
      { to: "/", label: "Dashboard", icon: LayoutDashboard, exact: true },
      { to: "/purchase", label: "Collection Entry", icon: ShoppingCart },
      { to: "/drying", label: "Drying & Polishing", icon: Droplets },
      { to: "/history", label: "Collection and Dispatch", icon: ClipboardList },
      { to: "/sorting", label: "Sorting & Grading", icon: Scissors },
      { to: "/warehousing", label: "Warehousing", icon: Warehouse },
      { to: "/warehouse-stock", label: "Godown Stock Summary", icon: Boxes },
      { to: "/payments", label: "Payments", icon: Wallet },
      { to: "/sacks", label: "Sack Summary", icon: Boxes },
      { to: "/farmers", label: "Farmers", icon: Users },
    ],
  },
  {
    title: "History",
    collapsible: true,
    items: [
      { to: "/sorting-history", label: "Sorting & Grading History", icon: History },
      { to: "/warehouse-history", label: "Warehousing History", icon: Archive },
    ],
  },
];

export function AppShell() {
  const { signOut, user, isAuthorized } = useAuth();
  const qc = useQueryClient();
  const warmPage = (to: string) => { if (isAuthorized && user?.id) prefetchRoutesPage(qc, to, user.id); };
  const { theme, toggle: toggleTheme } = useTheme();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(true);
  const [hovering, setHovering] = useState(false);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const isMobile = useIsMobile();

  const sections: NavSection[] = [
    ...SECTIONS,
    {
      title: "Settings",
      items: [
        {
          to: "/festival-settings",
          label: "Settings",
          icon: Sparkles,
        },
      ],
    },
  ];

  useEffect(() => {
    if (mobileOpen) document.body.style.overflow = "hidden";
    else document.body.style.overflow = "";
    return () => { document.body.style.overflow = ""; };
  }, [mobileOpen]);

  // Any route change closes the mobile drawer — one tap always navigates.
  useEffect(() => { setMobileOpen(false); }, [pathname]);

  const handleSignOut = async () => {
    await signOut();
    navigate({ to: "/auth", replace: true });
  };

  const isActive = (item: NavItem) =>
    item.exact ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`);


  const expanded = isMobile || !collapsed || hovering;

  const renderItem = (item: NavItem) => {
    const active = isActive(item);
    const Icon = item.icon;
    const link = (
      <Link
        key={item.to}
        to={item.to as string}
        onClick={() => setMobileOpen(false)}
        onPointerEnter={() => warmPage(item.to)}
        onFocus={() => warmPage(item.to)}
        onTouchStart={() => warmPage(item.to)}
        className={cn(
          "group relative flex items-center rounded-full text-sm font-medium transition-all duration-200",
          "min-h-11 px-3 gap-3",
          active
            ? "bg-primary text-primary-foreground shadow-[0_6px_20px_-4px] shadow-primary/40"
            : "text-sidebar-foreground/70 hover:bg-muted hover:text-sidebar-foreground",
          !expanded && "justify-center px-0 gap-0",
        )}
      >
        <Icon className={cn("size-[18px] shrink-0", active ? "text-primary-foreground" : "text-muted-foreground group-hover:text-foreground")} />
        <span className={cn("truncate", !expanded && "hidden")}>{item.label}</span>
      </Link>
    );
    return !expanded ? (
      <Tooltip key={item.to}>
        <TooltipTrigger asChild>{link}</TooltipTrigger>
        <TooltipContent side="right" className="font-medium">{item.label}</TooltipContent>
      </Tooltip>
    ) : link;
  };

  return (
    <TooltipProvider delayDuration={150}>
      <div className="relative flex min-h-screen w-full text-foreground">
        {/* mobile scrim */}
        {mobileOpen && (
          <div
            className="fixed inset-0 z-30 bg-foreground/30 backdrop-blur-[1px] lg:hidden"
            onClick={() => setMobileOpen(false)}
          />
        )}

        {/* Sidebar spacer (keeps content in place while the panel expands on hover) */}
        <div
          className={cn(
            "hidden lg:block shrink-0 transition-[width] duration-300 ease-out",
            expanded ? "w-[272px]" : "w-[80px]",
          )}
        />

        {/* Sidebar */}
        <aside
          onMouseEnter={() => !isMobile && setHovering(true)}
          onMouseLeave={() => !isMobile && setHovering(false)}
          className={cn(
            "fixed inset-y-0 left-0 z-40 flex flex-col shrink-0",
            "transition-[transform,width] duration-300 ease-out",
            "w-[272px]",
            collapsed && !hovering ? "lg:w-[80px]" : "lg:w-[272px]",
            mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0",
            "glass-nav border-r border-white/40 dark:border-white/10 shadow-[0_8px_32px_rgba(0,0,0,0.06)]",
          )}
        >

          {/* Header */}
          <div className={cn(
            "flex items-center gap-3 px-4 h-16 shrink-0 overflow-hidden",
            !expanded && "justify-center px-2",
          )}>
            <div className="size-10 rounded-2xl bg-card grid place-items-center shrink-0 p-1 border border-border">
              <RoutesLogo size={30} />
            </div>
            {expanded && (
              <div className="flex flex-col leading-tight min-w-0">
                <span className="font-semibold text-sidebar-foreground truncate text-sm tracking-wide">
                  Routes Agro Foods
                </span>
                <span className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground mt-0.5">
                  Operations
                </span>
              </div>
            )}
            <button
              className="lg:hidden ml-auto inline-flex size-10 items-center justify-center rounded-xl border border-border bg-card hover:bg-muted"
              onClick={() => setMobileOpen(false)}
              aria-label="Close menu"
            >
              <X className="size-4" />
            </button>
          </div>

          {/* Nav */}
          <nav className="flex-1 px-3 pb-4 space-y-1 overflow-y-auto overflow-x-hidden">
            {sections.map((section) => {
              const open = !section.collapsible || openSections[section.title] || section.items.some(isActive);
              return (
                <div key={section.title} className="space-y-1">
                  {expanded ? (
                    section.collapsible ? (
                      <button
                        type="button"
                        onClick={() => setOpenSections((s) => ({ ...s, [section.title]: !open }))}
                        className="w-full flex items-center justify-between px-3 pt-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground hover:text-foreground transition-colors"
                        aria-expanded={open}
                      >
                        <span>{section.title}</span>
                        <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
                      </button>
                    ) : (
                      <div className="px-3 pt-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                        {section.title}
                      </div>
                    )
                  ) : (
                    <div className="my-2 mx-3 border-t border-border/60" />
                  )}
                  {(!expanded || open) && section.items.map(renderItem)}
                </div>
              );
            })}
          </nav>



          <div className="hidden lg:block border-t border-sidebar-border p-3">
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className={cn(
                "w-full flex items-center gap-3 rounded-xl min-h-11 px-3 text-sm font-medium",
                "text-muted-foreground hover:bg-muted hover:text-foreground transition-colors",
                collapsed && "justify-center px-0 gap-0",
              )}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {collapsed ? <PanelLeft className="size-[18px]" /> : <><PanelLeftClose className="size-[18px]" /><span>Collapse</span></>}
            </button>
          </div>
        </aside>

        {/* Main */}
        <main className="flex-1 flex flex-col min-w-0">
          <header className="h-16 sticky top-0 z-30 flex items-center justify-between px-4 md:px-6 gap-3 glass-header border-b border-white/40 dark:border-white/10">
            <div className="flex items-center gap-3 min-w-0">
              <button
                className="lg:hidden inline-flex size-11 items-center justify-center rounded-xl border border-white/40 dark:border-white/10 glass shrink-0"
                onClick={() => setMobileOpen(true)}
                aria-label="Open menu"
              >
                <Menu className="size-5" />
              </button>
              <span className="text-sm md:text-base font-semibold tracking-tight truncate">Routes Operations</span>
              <span className="shrink-0 text-[10px] text-muted-foreground" title="Routes release 2026-12-11 · V6">V6</span>
            </div>
            <div className="flex items-center gap-2">
              <Button size="icon" variant="ghost" className="size-10 rounded-xl glass border border-white/40 dark:border-white/10" onClick={toggleTheme} aria-label="Toggle theme">
                {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
              </Button>
              <Button onClick={handleSignOut} size="sm" variant="ghost" className="h-10 rounded-xl glass border border-white/40 dark:border-white/10">
                <LogOut className="size-4 sm:mr-1.5" />
                <span className="hidden sm:inline">Sign out</span>
              </Button>
            </div>

          </header>

          <div className="flex-1 min-w-0 p-4 md:p-6 lg:p-8">
            <ActionAnimationProvider>
              <Outlet />
            </ActionAnimationProvider>
          </div>

          <footer className="glass-header border-t border-white/40 dark:border-white/10 px-4 md:px-6 py-4">
            <BrandFooter />
          </footer>
        </main>
      </div>
    </TooltipProvider>
  );
}
