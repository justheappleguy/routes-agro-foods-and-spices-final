import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { AuthProvider } from "../lib/auth-context";
import { ThemeProvider } from "../lib/theme";
import { FestivalProvider } from "../lib/festival-context";
import { supabase } from "../integrations/supabase/client";
import routesLogo from "../assets/routes-logo.png";
import cardamomBackground from "../assets/cardamom-background.png";
import { Toaster } from "sonner";
import { FestivalLayer } from "../components/festival/FestivalLayer";

function NotFoundComponent() {
  return (
    <div className="relative z-10 flex min-h-screen items-center justify-center bg-transparent px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>

        <h2 className="mt-4 text-xl font-semibold">
          Page not found
        </h2>

        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist.
        </p>

        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);

  const router = useRouter();

  useEffect(() => {}, [error]);

  return (
    <div className="relative z-10 flex min-h-screen items-center justify-center bg-transparent px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold">
          Something went wrong
        </h1>

        <p className="mt-2 text-sm text-muted-foreground">
          {(error instanceof Error ? error.message : String(error)) || "An unexpected error occurred."}
        </p>

        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
          >
            Try again
          </button>

          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background/80 px-4 py-2 text-sm font-medium"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route =
  createRootRouteWithContext<{ queryClient: QueryClient }>()({
    head: () => ({
      meta: [
        { charSet: "utf-8" },
        {
          name: "viewport",
          content: "width=device-width, initial-scale=1",
        },
        { title: "Routes Agro Operations" },
        {
          name: "description",
          content:
            "Cardamom procurement, drying, sorting and dispatch operations for Routes Agro Foods & Spices.",
        },
        {
          property: "og:title",
          content: "Routes Agro Operations",
        },
        {
          property: "og:description",
          content: "Cardamom procurement operations portal.",
        },
        {
          property: "og:type",
          content: "website",
        },
        {
          name: "twitter:card",
          content: "summary",
        },
      ],

      links: [
        {
          rel: "stylesheet",
          href: appCss,
        },
        {
          rel: "icon",
          type: "image/png",
          href: routesLogo,
        },
        {
          rel: "apple-touch-icon",
          href: routesLogo,
        },
        {
          rel: "preconnect",
          href: "https://fonts.googleapis.com",
        },
        {
          rel: "preconnect",
          href: "https://fonts.gstatic.com",
          crossOrigin: "anonymous",
        },
        {
          rel: "stylesheet",
          href:
            "https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500&display=swap",
        },
      ],
    }),

    shellComponent: RootShell,
    component: RootComponent,
    notFoundComponent: NotFoundComponent,
    errorComponent: ErrorComponent,
  });

function RootShell({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>

      <body className="bg-transparent">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function AuthListener() {
  const router = useRouter();
  const { queryClient } = Route.useRouteContext();

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (
        event !== "SIGNED_IN" &&
        event !== "SIGNED_OUT" &&
        event !== "USER_UPDATED"
      ) {
        return;
      }

      router.invalidate();

      if (event !== "SIGNED_OUT") {
        queryClient.invalidateQueries();
      }
    });

    return () => data.subscription.unsubscribe();
  }, [router, queryClient]);

  return null;
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <FestivalProvider>
          <AuthProvider>
            <AuthListener />

            {/* =====================================================
                GLOBAL CARDAMOM BACKGROUND
                Slightly softened for better text readability
                ===================================================== */}
            <div className="fixed inset-0 z-0 overflow-hidden bg-black">
              {/* Background image */}
              <div
                aria-hidden
                className="absolute -inset-[6px] bg-cover bg-center bg-no-repeat"
                style={{
                  backgroundImage: `url(${cardamomBackground})`,
                  filter:
                    "blur(2px) brightness(0.76) saturate(0.95)",
                  transform: "scale(1.015)",
                }}
              />

              {/* Very light haze */}
              <div
                aria-hidden
                className="absolute inset-0 bg-white/10"
              />

              {/* Subtle dark readability layer */}
              <div
                aria-hidden
                className="absolute inset-0 bg-black/12"
              />

              {/* Gentle green atmosphere */}
              <div
                aria-hidden
                className="absolute inset-0 bg-gradient-to-br from-emerald-950/18 via-transparent to-green-950/24"
              />
            </div>

            {/* =====================================================
                ALL PAGE CONTENT
                ===================================================== */}
            <div className="relative z-10 min-h-screen bg-transparent">
              <Outlet />
            </div>

            <FestivalLayer />

            <Toaster
              position="top-right"
              richColors
              closeButton
            />
          </AuthProvider>
        </FestivalProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}