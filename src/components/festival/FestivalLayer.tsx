import { useFestival } from "@/lib/festival-context";
import { FestivalEffectCanvas } from "./FestivalEffectCanvas";
import { IndianFlagEffect } from "./IndianFlagEffect";
import { cn } from "@/lib/utils";
import { Minus, PartyPopper, X } from "lucide-react";

/**
 * Independent decorative overlay. Every layer is `pointer-events-none`
 * except the tiny greeting card controls.
 */
export function FestivalLayer() {
  const { active, minimized, hidden, setMinimized, setHidden } = useFestival();

  if (hidden || active.length === 0) return null;

  // At most two celebrations get visual effects; the rest are listed in the card.
  const visible = active.slice(0, 2);
  const extra = active.slice(2);

  if (minimized) {
    return (
      <button
        type="button"
        onClick={() => setMinimized(false)}
        aria-label={`Show celebration: ${active[0]!.greeting}`}
        className="fixed right-3 top-3 z-[45] flex size-8 items-center justify-center rounded-full border border-white/25 bg-background/60 text-primary shadow-md backdrop-blur-md transition hover:scale-105"
      >
        <PartyPopper className="size-4" />
      </button>
    );
  }

  return (
    <>
      {visible.map((festival) =>
        festival.effect === "flag" ? (
          <IndianFlagEffect key={festival.key} side={festival.side} />
        ) : (
          <FestivalEffectCanvas
            key={festival.key}
            effect={festival.effect}
            intensity={festival.intensity}
            side={festival.side}
          />
        ),
      )}

      {visible.map((festival, index) => (
        <div
          key={`${festival.key}-card`}
          className={cn(
            "pointer-events-none fixed z-[45] max-w-[68vw]",
            festival.side === "right" ? "right-3" : "left-3",
            index === 0 ? "top-3" : "top-3",
          )}
        >
          <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-white/25 bg-background/55 py-1 pl-3 pr-1 text-xs font-medium text-foreground shadow-lg backdrop-blur-xl">
            <span className="truncate">{festival.greeting}</span>

            {index === 0 && extra.length > 0 && (
              <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] text-primary">
                +{extra.length} more
              </span>
            )}

            {index === 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setMinimized(true)}
                  aria-label="Minimize celebration"
                  className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground"
                >
                  <Minus className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setHidden(true)}
                  aria-label="Hide celebration for this session"
                  className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </>
            )}
          </div>

          {index === 0 && extra.length > 0 && (
            <div className="pointer-events-auto mt-1 rounded-2xl border border-white/20 bg-background/50 px-3 py-1.5 text-[11px] text-muted-foreground shadow backdrop-blur-xl">
              {extra.map((item) => (
                <div key={item.key} className="truncate">
                  {item.greeting}
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </>
  );
}
