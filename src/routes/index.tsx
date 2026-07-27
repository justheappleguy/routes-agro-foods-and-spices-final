import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Routes Operations BYO" },
      {
        name: "description",
        content: "A blank React + Vite application ready for your own Supabase backend.",
      },
      { property: "og:title", content: "Routes Operations BYO" },
      {
        property: "og:description",
        content: "A blank React + Vite application ready for your own Supabase backend.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-6 text-center">
      <div className="max-w-xl space-y-4">
        <h1 className="text-4xl font-bold tracking-tight text-foreground">
          Routes Operations BYO
        </h1>
        <p className="text-lg text-muted-foreground">
          A blank React + Vite application ready for your own Supabase backend.
        </p>
        <p className="text-sm text-muted-foreground">
          Connect your Supabase project to continue building.
        </p>
      </div>
    </div>
  );
}
