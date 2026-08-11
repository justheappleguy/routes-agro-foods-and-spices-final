import appleGuyLogo from "@/assets/just-the-apple-guy.png";
import { cn } from "@/lib/utils";

/**
 * Global ownership / licensing footer shown on every screen, including auth.
 */
export function BrandFooter({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 text-center text-[11px] leading-relaxed text-muted-foreground sm:flex-row sm:gap-3",
        className,
      )}
    >
      <img
        src={appleGuyLogo}
        alt="Just The Apple Guy"
        className="h-8 w-auto shrink-0 object-contain"
        loading="lazy"
      />
      <span className="max-w-2xl">
        © {new Date().getFullYear()} Just The Apple Guy. All Rights Reserved.
        {" | "}
        Developed, Licensed &amp; Managed by Just The Apple Guy for Routes Agro Foods &amp; Spices.
      </span>
    </div>
  );
}
