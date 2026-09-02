type Props = { side: "left" | "right" };

/** Small, elegant waving tricolour — pure CSS, three DOM nodes. */
export function IndianFlagEffect({ side }: Props) {
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed top-20 select-none"
      style={{ [side]: 18, zIndex: 20 } as React.CSSProperties}
    >
      <style>{`
        @keyframes routes-flag-wave {
          0%, 100% { transform: perspective(240px) rotateY(0deg) skewY(0.6deg); }
          50% { transform: perspective(240px) rotateY(10deg) skewY(-0.8deg); }
        }
        @media (prefers-reduced-motion: reduce) {
          .routes-flag { animation: none !important; }
        }
      `}</style>
      <div className="flex items-start gap-1">
        <div className="h-16 w-[2px] rounded-full bg-neutral-400/70" />
        <div
          className="routes-flag h-11 w-16 overflow-hidden rounded-[3px] shadow-lg shadow-black/20"
          style={{
            animation: "routes-flag-wave 3.6s ease-in-out infinite",
            transformOrigin: "left center",
          }}
        >
          <div className="h-1/3 bg-[#FF9933]" />
          <div className="relative h-1/3 bg-white">
            <div className="absolute left-1/2 top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px] border-[#0a3d91]" />
          </div>
          <div className="h-1/3 bg-[#138808]" />
        </div>
      </div>
    </div>
  );
}
