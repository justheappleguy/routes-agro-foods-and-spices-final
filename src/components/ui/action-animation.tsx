import { useCallback, useState, type ReactNode } from "react";
import { Truck, PackageCheck, IndianRupee, Sprout, Warehouse } from "lucide-react";

export type ActionAnimationKind =
  | "dispatch"
  | "collection"
  | "payment"
  | "release"
  | "warehouse";

const CONFIG: Record<ActionAnimationKind, { label: string; node: ReactNode }> = {
  dispatch: {
    label: "Dispatched",
    node: (
      <div className="relative h-16 w-64 overflow-hidden">
        <div className="absolute bottom-3 left-0 right-0 h-px bg-border" />
        <div className="absolute bottom-4 left-0 anim-truck-drive text-brand">
          <Truck className="size-10" />
        </div>
        <div className="absolute bottom-1 left-0 right-0 flex justify-between opacity-40">
          {Array.from({ length: 12 }).map((_, i) => (
            <span key={i} className="h-px w-3 bg-muted-foreground" />
          ))}
        </div>
      </div>
    ),
  },
  collection: {
    label: "Collection saved",
    node: (
      <div className="relative grid h-16 w-16 place-items-center">
        <span className="absolute inset-0 rounded-full bg-brand/15 anim-ripple" />
        <Sprout className="size-9 text-brand anim-pop" />
      </div>
    ),
  },
  payment: {
    label: "Payment recorded",
    node: (
      <div className="relative h-16 w-24">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="absolute left-1/2 grid size-8 -translate-x-1/2 place-items-center rounded-full bg-brand/15 text-brand anim-coin-drop"
            style={{ animationDelay: `${i * 180}ms` }}
          >
            <IndianRupee className="size-4" />
          </span>
        ))}
      </div>
    ),
  },
  release: {
    label: "Stock released",
    node: (
      <div className="relative grid h-16 w-16 place-items-center">
        <span className="absolute inset-0 rounded-full bg-sky-500/15 anim-ripple" />
        <PackageCheck className="size-9 text-sky-600 anim-pop" />
      </div>
    ),
  },
  warehouse: {
    label: "Warehouse updated",
    node: (
      <div className="relative grid h-16 w-16 place-items-center">
        <span className="absolute inset-0 rounded-full bg-emerald-500/15 anim-ripple" />
        <Warehouse className="size-9 text-emerald-600 anim-pop" />
      </div>
    ),
  },
};

/**
 * Full-screen celebratory micro-animation played after a successful action.
 * Use through {@link useActionAnimation}.
 */
export function ActionAnimation({
  kind,
  label,
}: {
  kind: ActionAnimationKind;
  label?: string;
}) {
  const cfg = CONFIG[kind];
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[100] grid place-items-center bg-background/60 backdrop-blur-[2px] anim-fade-in"
    >
      <div className="flex flex-col items-center gap-3 rounded-3xl border border-border/60 bg-card/95 px-10 py-8 shadow-xl">
        {cfg.node}
        <div className="text-sm font-medium text-foreground">{label ?? cfg.label}</div>
      </div>
    </div>
  );
}

/** Returns a `play()` trigger plus the overlay node to render. */
export function useActionAnimation(duration = 1500) {
  const [state, setState] = useState<{ kind: ActionAnimationKind; label?: string } | null>(null);

  const play = useCallback(
    (kind: ActionAnimationKind, label?: string) => {
      setState({ kind, label });
      window.setTimeout(() => setState(null), duration);
    },
    [duration],
  );

  return {
    play,
    animation: state ? <ActionAnimation kind={state.kind} label={state.label} /> : null,
  };
}

/** Small animated placeholder used instead of plain "Loading…" text. */
export function InlineLoader({ label = "Loading" }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-muted-foreground">
      <span className="flex gap-1">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="size-1.5 rounded-full bg-brand anim-dot-bounce"
            style={{ animationDelay: `${i * 140}ms` }}
          />
        ))}
      </span>
      <span className="text-sm">{label}…</span>
    </span>
  );
}

/** Table-row loading placeholder. */
export function LoadingRow({ colSpan, label }: { colSpan: number; label?: string }) {
  return (
    <tr>
      <td colSpan={colSpan} className="p-8 text-center">
        <InlineLoader label={label} />
      </td>
    </tr>
  );
}
