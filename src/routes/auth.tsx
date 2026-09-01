import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "sonner";
import { RoutesLogo } from "@/components/brand/Logo";
import { BrandFooter } from "@/components/brand/BrandFooter";
import { Eye, EyeOff, Loader2, LogIn } from "lucide-react";

import cardamomBackground from "@/assets/cardamom-background.png";

export const Route = createFileRoute("/auth")({
  ssr: false,
  component: AuthPage,
});

function AuthPage() {
  const { session, loading, isAuthorized } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);

  useEffect(() => {
    if (!loading && session && isAuthorized) {
      navigate({ to: "/" as string, replace: true });
    }
  }, [session, loading, isAuthorized, navigate]);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);

    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    setBusy(false);

    if (error) {
      toast.error(error.message);
      return;
    }

    toast.success("Welcome back");
    navigate({ to: "/" as string, replace: true });
  };

  const handleForgot = async () => {
    if (!email.trim()) {
      toast.error("Enter your email first");
      return;
    }

    const { error } = await supabase.auth.resetPasswordForEmail(
      email.trim(),
      {
        redirectTo: `${window.location.origin}/auth`,
      }
    );

    if (error) {
      toast.error(error.message);
      return;
    }

    toast.success("Reset link sent — check your email");
    setForgotOpen(false);
  };

  return (
    <div className="relative min-h-screen w-full overflow-hidden bg-black">
      {/* Cardamom image background */}
      <div
        aria-hidden
        className="absolute inset-0 bg-cover bg-center bg-no-repeat"
        style={{
          backgroundImage: `url(${cardamomBackground})`,
        }}
      />

      {/* Dark overlay for readability */}
      <div
        aria-hidden
        className="absolute inset-0 bg-black/55"
      />

      {/* Ambient color effects */}
      <div aria-hidden className="absolute inset-0">
        <div className="absolute -top-40 -left-40 size-[520px] rounded-full bg-brand/25 blur-3xl" />
        <div className="absolute -bottom-40 -right-40 size-[560px] rounded-full bg-emerald-500/20 blur-3xl" />

        <div
          className="absolute inset-0 opacity-[0.08] mix-blend-overlay"
          style={{
            backgroundImage:
              "radial-gradient(circle at 25% 20%, currentColor 1px, transparent 1px)",
            backgroundSize: "24px 24px",
          }}
        />
      </div>

      <div className="relative z-10 min-h-screen grid place-items-center px-4 py-10">
        <div className="w-full max-w-md">
          <div className="flex flex-col items-center gap-3 mb-6">
            <div className="glass rounded-[2rem] p-6">
              <RoutesLogo size={160} />
            </div>

            <div className="text-center text-white">
              <div className="text-xl font-semibold tracking-tight">
                Routes Agro Foods & Spices
              </div>

              <div className="text-xs uppercase tracking-[0.22em] text-white/70 mt-1">
                Operations Portal
              </div>
            </div>
          </div>

          <Card className="glass-strong rounded-[28px] overflow-hidden">
            <CardContent className="p-7 space-y-5">
              <div>
                <h1 className="text-lg font-semibold tracking-tight">
                  Sign in
                </h1>

                <p className="text-sm text-muted-foreground mt-1">
                  Enter your admin credentials to continue.
                </p>
              </div>

              <form onSubmit={handleSignIn} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="email">Email</Label>

                  <Input
                    id="email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    required
                    className="h-11 rounded-xl"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="password">Password</Label>

                    <button
                      type="button"
                      onClick={() => setForgotOpen((o) => !o)}
                      className="text-xs font-medium text-brand hover:underline"
                    >
                      Forgot password?
                    </button>
                  </div>

                  <div className="relative">
                    <Input
                      id="password"
                      type={showPw ? "text" : "password"}
                      autoComplete="current-password"
                      required
                      className="h-11 rounded-xl pr-10"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />

                    <button
                      type="button"
                      onClick={() => setShowPw((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      tabIndex={-1}
                      aria-label={
                        showPw ? "Hide password" : "Show password"
                      }
                    >
                      {showPw ? (
                        <EyeOff className="size-4" />
                      ) : (
                        <Eye className="size-4" />
                      )}
                    </button>
                  </div>
                </div>

                {forgotOpen && (
                  <div className="rounded-xl border border-border/60 bg-muted/40 p-3 text-sm">
                    <p className="text-muted-foreground">
                      Send a password reset link to{" "}
                      <span className="font-medium text-foreground">
                        {email || "your email"}
                      </span>
                      ?
                    </p>

                    <div className="mt-2 flex justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setForgotOpen(false)}
                      >
                        Cancel
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        onClick={handleForgot}
                      >
                        Send link
                      </Button>
                    </div>
                  </div>
                )}

                <Button
                  type="submit"
                  disabled={busy}
                  className="w-full h-11 rounded-xl"
                >
                  {busy ? (
                    <>
                      <Loader2 className="size-4 mr-2 animate-spin" />
                      Signing in…
                    </>
                  ) : (
                    <>
                      <LogIn className="size-4 mr-2" />
                      Sign in
                    </>
                  )}
                </Button>
              </form>
            </CardContent>
          </Card>

          <p className="text-center text-[11px] text-white/70 mt-6">
            Authorized access only
          </p>

          <BrandFooter className="mt-4" />
        </div>
      </div>
    </div>
  );
}