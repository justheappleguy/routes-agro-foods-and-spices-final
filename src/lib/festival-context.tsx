import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import { useLocation } from "@tanstack/react-router";
import { supabase } from "../integrations/supabase/client";

/* ============================================================
   TYPES
   ============================================================ */

export type Festival = {
  id?: string;
  name?: string;
  date?: string;
  startDate?: string;
  endDate?: string;
  theme?: string;
  animation?: string;
  [key: string]: unknown;
};

export type FestivalTheme =
  | "onam"
  | "vishu"
  | "diwali"
  | "christmas"
  | "new-year"
  | "independence-day"
  | "republic-day"
  | "easter"
  | "eid"
  | "muharram";

export type FestivalState = {
  active: boolean;
  today: string | null;
  festival: Festival | null;
  loading: boolean;
};

const INITIAL_STATE: FestivalState = {
  active: false,
  today: null,
  festival: null,
  loading: true,
};

const FestivalContext = createContext<FestivalState>(INITIAL_STATE);

const STYLE_ID = "routes-festival-visual-system";

/* ============================================================
   HELPERS
   ============================================================ */

function normalize(value: unknown): string {
  if (typeof value !== "string") return "";

  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function getFestivalName(festival: Festival | null): string {
  if (!festival) return "";

  const value =
    festival.name ??
    festival.title ??
    festival.festival ??
    festival.id ??
    "";

  return typeof value === "string" ? value : "";
}

function getFestivalTheme(festival: Festival | null): FestivalTheme | null {
  if (!festival) return null;

  const candidates = [festival.theme, festival.id, festival.name];

  for (const candidate of candidates) {
    const value = normalize(candidate);

    if (value === "onam" || value === "thiruvonam") return "onam";
    if (value === "vishu" || value === "vishu-kani") return "vishu";
    if (value === "diwali" || value === "deepavali" || value === "deepawali") return "diwali";
    if (value === "christmas" || value === "christmas-day") return "christmas";
    if (value === "new-year" || value === "new-years-day" || value === "new-year-day") return "new-year";
    if (value === "independence-day") return "independence-day";
    if (value === "republic-day") return "republic-day";
    if (
      value === "easter" ||
      value === "easter-sunday"
    ) return "easter";
    if (
      value === "eid" ||
      value === "eid-ul-fitr" ||
      value === "eid-al-fitr" ||
      value === "eid-ul-adha" ||
      value === "eid-al-adha"
    ) return "eid";
    if (
      value === "muharram" ||
      value === "muharram-day" ||
      value === "islamic-new-year"
    ) return "muharram";
  }

  const name = normalize(getFestivalName(festival));

  if (name.includes("onam") || name.includes("thiruvonam")) return "onam";
  if (name.includes("vishu")) return "vishu";
  if (name.includes("diwali") || name.includes("deepavali") || name.includes("deepawali")) return "diwali";
  if (name.includes("christmas")) return "christmas";
  if (name.includes("new-year") || name.includes("new-years")) return "new-year";
  if (name.includes("independence-day")) return "independence-day";
  if (name.includes("republic-day")) return "republic-day";
  if (name.includes("easter")) return "easter";
  if (
    name.includes("eid-ul-fitr") ||
    name.includes("eid-al-fitr") ||
    name.includes("eid-ul-adha") ||
    name.includes("eid-al-adha") ||
    name === "eid"
  ) return "eid";
  if (
    name.includes("muharram") ||
    name.includes("islamic-new-year")
  ) return "muharram";

  return null;
}

function removeFestivalClasses(root: HTMLElement): void {
  root.classList.remove(
    "festival-mode",
    "festival-onam",
    "festival-vishu",
    "festival-diwali",
    "festival-christmas",
    "festival-new-year",
    "festival-independence-day",
    "festival-republic-day",
    "festival-easter",
    "festival-eid",
    "festival-muharram",
  );

  Array.from(root.classList)
    .filter((name) => name.startsWith("festival-"))
    .forEach((name) => {
      root.classList.remove(name);
    });

  root.removeAttribute("data-festival");
  root.removeAttribute("data-festival-theme");
  root.removeAttribute("data-festival-animation");
}

function ensureFestivalStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = FESTIVAL_CSS;
  document.head.appendChild(style);
}

function makeParticles(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: index,
    x: (index * 37.17 + 11) % 100,
    y: (index * 61.31 + 7) % 100,
    delay: (index * 0.37) % 7,
    duration: 5 + ((index * 0.73) % 6),
    scale: 0.55 + ((index * 0.29) % 0.85),
    size: 1.6 + ((index * 1.17) % 4.8),
    depth: 0.35 + ((index * 0.19) % 0.65),
    drift: -28 + ((index * 13.7) % 56),
    blur: 0.15 + ((index * 0.41) % 1.9),
    rotation: -18 + ((index * 17.3) % 36),
  }));
}

const PARTICLES = makeParticles(64);

/* ============================================================
   FESTIVAL GREETING
   ============================================================ */

function getFestivalGreeting(theme: FestivalTheme): string {
  switch (theme) {
    case "onam": return "Happy Onam";
    case "vishu": return "Happy Vishu";
    case "diwali": return "Happy Diwali";
    case "christmas": return "Merry Christmas";
    case "new-year": return "Happy New Year";
    case "independence-day": return "Happy Independence Day";
    case "republic-day": return "Happy Republic Day";
    case "easter": return "Happy Easter";
    case "eid": return "Eid Mubarak";
    case "muharram": return "Muharram Mubarak";
  }
}

function FestivalGreeting({ theme }: { theme: FestivalTheme }) {
  return (
    <div className={`festival-greeting festival-greeting-${theme}`}>
      <span className="festival-greeting-line" />
      <div className="festival-greeting-copy">
        <span className="festival-greeting-label">Routes Agro</span>
        <strong>{getFestivalGreeting(theme)}</strong>
      </div>
      <span className="festival-greeting-line" />
    </div>
  );
}

/* ============================================================
   GENERIC DECORATION
   ============================================================ */

function GlowField({ theme }: { theme: FestivalTheme }) {
  return (
    <div className={`festival-glow-field festival-glow-${theme}`}>
      <span className="festival-glow festival-glow-a" />
      <span className="festival-glow festival-glow-b" />
      <span className="festival-glow festival-glow-c" />
    </div>
  );
}

function CornerLights({ theme }: { theme: FestivalTheme }) {
  return (
    <div className={`festival-corners festival-corners-${theme}`}>
      <span />
      <span />
      <span />
      <span />
    </div>
  );
}

function FloatingParticles({ theme, count = 20 }: { theme: FestivalTheme; count?: number }) {
  return (
    <div className={`festival-particles festival-particles-${theme}`}>
      {PARTICLES.slice(0, count).map((particle) => (
        <span
          key={particle.id}
          style={
            {
              left: `${particle.x}%`,
              top: `${particle.y}%`,
              animationDelay: `${particle.delay}s`,
              animationDuration: `${particle.duration}s`,
              "--particle-scale": particle.scale,
              "--particle-size": `${particle.size}px`,
              "--particle-depth": particle.depth,
              "--particle-drift": `${particle.drift}px`,
              "--particle-blur": `${particle.blur}px`,
              "--particle-rotation": `${particle.rotation}deg`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/* ============================================================
   ONAM
   ============================================================ */

function OnamFallingFlowers() {
  const flowers = Array.from(
    { length: 22 },
    (_, index) => index,
  );

  const flowerRefs = useRef<
    Array<HTMLSpanElement | null>
  >([]);

  useEffect(() => {
    let frameId = 0;

    const startTime = performance.now();

    const animate = (now: number) => {
      const elapsed = now - startTime;

      flowerRefs.current.forEach(
        (element, index) => {
          if (!element) return;

          /*
           * Every flower has its own cycle length and starting
           * offset. This creates a continuous stream rather than
           * one synchronized batch.
           */
          const cycleDuration =
            8200 +
            ((index * 430) % 4200);

          const offset =
            (index * 620) % cycleDuration;

          const progress =
            ((elapsed + offset) %
              cycleDuration) /
            cycleDuration;

          /*
           * Top-right entrance -> slow fall -> middle fade.
           * The flower never needs to travel down the whole page.
           */
          const startX =
            8 +
            ((index * 21.7) % 90);

          const fallDistance =
            300 +
            ((index * 7) % 80);

          const y =
            -52 +
            progress *
              fallDistance;

          const windStrength =
            18 +
            ((index * 7.4) % 24);

          const wind =
            Math.sin(
              progress *
                Math.PI *
                2 +
                index * 0.83,
            ) *
              windStrength +
            Math.sin(
              progress *
                Math.PI *
                5 +
                index,
            ) *
              8;

          const x =
            startX +
            (wind / 100) * 20;

          const rotation =
            -35 +
            index * 19 +
            progress * 420;

          const scale =
            0.7 +
            Math.sin(
              progress * Math.PI,
            ) *
              0.24;

          const fadeIn =
            Math.min(
              1,
              progress / 0.09,
            );

          const fadeOut =
            progress <= 0.62
              ? 1
              : Math.max(
                  0,
                  1 -
                    (progress - 0.62) /
                      0.38,
                );

          const opacity =
            Math.min(
              0.92,
              fadeIn * fadeOut,
            );

          const blur =
            progress > 0.72
              ? Math.min(
                  2.5,
                  (progress - 0.72) *
                    8,
                )
              : 0;

          element.style.transform =
            `translate3d(${x}px, ${y}px, 0) ` +
            `rotate(${rotation}deg) ` +
            `scale(${scale})`;

          element.style.opacity =
            String(opacity);

          element.style.filter =
            `blur(${blur.toFixed(2)}px) ` +
            `drop-shadow(0 2px 3px rgba(63,29,10,0.15))`;
        },
      );

      frameId =
        requestAnimationFrame(
          animate,
        );
    };

    frameId =
      requestAnimationFrame(
        animate,
      );

    return () => {
      cancelAnimationFrame(
        frameId,
      );
    };
  }, []);

  return (
    <div
      className="onam-falling-flowers-js"
      aria-hidden="true"
    >
      {flowers.map((index) => (
        <span
          key={index}
          ref={(element) => {
            flowerRefs.current[index] =
              element;
          }}
          className={`js-falling-flower js-flower-${index % 5}`}
          style={
            {
              "--size":
                `${17 + ((index * 2.3) % 14)}px`,
            } as CSSProperties
          }
        >
          <i className="js-flower-petal js-flower-petal-1" />
          <i className="js-flower-petal js-flower-petal-2" />
          <i className="js-flower-petal js-flower-petal-3" />
          <i className="js-flower-petal js-flower-petal-4" />
          <i className="js-flower-petal js-flower-petal-5" />
          <i className="js-flower-petal js-flower-petal-6" />

          <b className="js-flower-center" />
          <em className="js-flower-highlight" />
        </span>
      ))}
    </div>
  );
}

function OnamCornerFoliage() {
  return (
    <div className="onam-corner-foliage" aria-hidden="true">
      <span className="foliage-stem" />
      <span className="foliage-leaf foliage-leaf-1" />
      <span className="foliage-leaf foliage-leaf-2" />
      <span className="foliage-leaf foliage-leaf-3" />
    </div>
  );
}

function OnamOverlay() {
  return (
    <>
      <GlowField theme="onam" />

      <div className="onam-frame">
        <div
          className="onam-title-mark"
          aria-hidden="true"
        >
          <span />
          <b>Happy Onam</b>
          <span />
        </div>

        <OnamFallingFlowers />
      </div>

      <FloatingParticles
        theme="onam"
        count={4}
      />
    </>
  );
}

function VishuLamp() {
  return (
    <div className="vishu-lamp">
      <div className="vishu-flame"><span /></div>
      <div className="vishu-bowl" />
      <div className="vishu-neck" />
      <div className="vishu-body">
        <span /><span /><span />
      </div>
      <div className="vishu-base" />
    </div>
  );
}

function Vishukkani() {
  return (
    <div className="vishukkani">
      <div className="vishukkani-tray">
        <div className="vishukkani-rice" />
        <span className="kani-fruit kani-fruit-a" />
        <span className="kani-fruit kani-fruit-b" />
        <span className="kani-fruit kani-fruit-c" />
        <span className="kani-cucumber kani-cucumber-a" />
        <span className="kani-cucumber kani-cucumber-b" />
        <span className="kani-coin kani-coin-a" />
        <span className="kani-coin kani-coin-b" />
        <div className="kani-mirror"><span /></div>
      </div>
    </div>
  );
}

function VishuOverlay() {
  return (
    <>
      <GlowField theme="vishu" />
      <CornerLights theme="vishu" />
      <div className="vishu-sunrise" />
      <div className="vishu-gold-line" />
      <VishuLamp />
      <Vishukkani />
      <FloatingParticles theme="vishu" count={18} />
    </>
  );
}

/* ============================================================
   DIWALI
   ============================================================ */

function Diya({ index }: { index: number }) {
  return (
    <div className={`diya diya-${index}`}>
      <div className="diya-flame"><span /></div>
      <div className="diya-wick" />
      <div className="diya-bowl" />
    </div>
  );
}

function DiwaliOverlay() {
  const diyas = Array.from({ length: 8 }, (_, index) => index + 1);
  const lights = Array.from({ length: 18 }, (_, index) => index);
  const sparkles = Array.from({ length: 26 }, (_, index) => index);

  return (
    <>
      <GlowField theme="diwali" />
      <CornerLights theme="diwali" />
      <div className="diwali-string">
        {lights.map((index) => (
          <span key={index} style={{ "--i": index } as CSSProperties} />
        ))}
      </div>
      <div className="diwali-diyas">
        {diyas.map((index) => (
          <Diya key={index} index={index} />
        ))}
      </div>
      <div className="diwali-sparkles">
        {sparkles.map((index) => (
          <span key={index} style={{ "--i": index } as CSSProperties} />
        ))}
      </div>
      <FloatingParticles theme="diwali" count={30} />
    </>
  );
}

/* ============================================================
   CHRISTMAS
   ============================================================ */

function ChristmasTree() {
  const lights = Array.from({ length: 18 }, (_, index) => index);
  return (
    <div className="christmas-tree">
      <div className="christmas-star"><span /></div>
      <div className="tree-layer tree-layer-a" />
      <div className="tree-layer tree-layer-b" />
      <div className="tree-layer tree-layer-c" />
      <div className="tree-trunk" />
      <div className="tree-lights">
        {lights.map((index) => (
          <span key={index} style={{ "--i": index } as CSSProperties} />
        ))}
      </div>
    </div>
  );
}

function SnowField() {
  return (
    <div className="snow-field">
      {PARTICLES.slice(0, 44).map((particle) => (
        <span
          key={particle.id}
          style={
            {
              left: `${particle.x}%`,
              animationDelay: `${particle.delay}s`,
              animationDuration: `${particle.duration + 3}s`,
              opacity: 0.28 + particle.depth * 0.58,
              "--snow-size": `${particle.size + 0.8}px`,
              "--snow-depth": particle.depth,
              "--snow-drift": `${particle.drift}px`,
              "--snow-blur": `${particle.blur}px`,
              "--snow-rotation": `${particle.rotation}deg`,
            } as CSSProperties
          }
        >
          <i />
        </span>
      ))}
    </div>
  );
}

function ChristmasOverlay() {
  const lights = Array.from({ length: 22 }, (_, index) => index);
  return (
    <>
      <GlowField theme="christmas" />
      <CornerLights theme="christmas" />
      <div className="christmas-garland">
        {lights.map((index) => (
          <span key={index} style={{ "--i": index } as CSSProperties} />
        ))}
      </div>
      <ChristmasTree />
      <SnowField />
      <div className="christmas-mist" />
    </>
  );
}

/* ============================================================
   NEW YEAR
   ============================================================ */

function NewYearOverlay() {
  const sparkles = Array.from({ length: 36 }, (_, index) => index);
  const confetti = Array.from({ length: 48 }, (_, index) => index);

  return (
    <>
      <GlowField theme="new-year" />
      <CornerLights theme="new-year" />
      <div className="new-year-radial" />
      <div className="new-year-sparkles">
        {sparkles.map((index) => (
          <span key={index} style={{ "--i": index } as CSSProperties} />
        ))}
      </div>
      <div className="new-year-confetti">
        {confetti.map((index) => (
          <span
            key={index}
            style={
              {
                "--i": index,
                "--spinX": `${(index * 45) % 360}deg`,
                "--spinY": `${(index * 60) % 360}deg`,
              } as CSSProperties
            }
          />
        ))}
      </div>
      <div className="new-year-orbit">
        <span /><span /><span />
      </div>
    </>
  );
}

/* ============================================================
   INDIAN NATIONAL DAYS
   ============================================================ */

function AshokaChakra({ side }: { side: "left" | "right" }) {
  const spokes = Array.from({ length: 24 }, (_, index) => index);
  return (
    <div className={`ashoka-chakra ashoka-chakra-${side}`}>
      <div className="chakra-ring">
        {spokes.map((index) => (
          <span key={index} style={{ "--i": index } as CSSProperties} />
        ))}
      </div>
      <div className="chakra-center" />
    </div>
  );
}

function TricolorOverlay({ theme }: { theme: "independence-day" | "republic-day" }) {
  const particles = PARTICLES.slice(0, 30);
  return (
    <>
      <GlowField theme={theme} />
      <CornerLights theme={theme} />
      <div className={`tricolor-ribbons tricolor-${theme}`}>
        <span /><span /><span />
      </div>
      <AshokaChakra side="left" />
      <AshokaChakra side="right" />
      <div className="tricolor-particles">
        {particles.map((particle) => (
          <span
            key={particle.id}
            style={
              {
                left: `${particle.x}%`,
                top: `${particle.y}%`,
                animationDelay: `${particle.delay}s`,
                animationDuration: `${particle.duration + 1}s`,
                "--particle-scale": particle.scale,
                "--particle-size": `${particle.size}px`,
                "--particle-depth": particle.depth,
                "--particle-drift": `${particle.drift}px`,
                "--particle-blur": `${particle.blur}px`,
                "--particle-rotation": `${particle.rotation}deg`,
              } as CSSProperties
            }
          />
        ))}
      </div>
    </>
  );
}

/* ============================================================
   FESTIVAL VISUAL LAYER
   ============================================================ */


/* ============================================================
   EASTER
   ============================================================ */

function EasterOverlay() {
  const petals = Array.from(
    { length: 18 },
    (_, index) => index,
  );

  const eggs = Array.from(
    { length: 7 },
    (_, index) => index,
  );

  return (
    <>
      <GlowField theme="easter" />
      <div className="easter-bloom-haze" />

      <div className="easter-eggs">
        {eggs.map((index) => (
          <span
            key={index}
            style={
              {
                "--i": index,
                "--x": `${8 + ((index * 15) % 86)}%`,
                "--y": `${8 + ((index * 19) % 70)}%`,
              } as CSSProperties
            }
          />
        ))}
      </div>

      <div className="easter-petals">
        {petals.map((index) => (
          <span
            key={index}
            style={
              {
                "--i": index,
                left: `${8 + ((index * 17) % 90)}%`,
                top: `${4 + ((index * 29) % 82)}%`,
              } as CSSProperties
            }
          />
        ))}
      </div>

      <FloatingParticles
        theme="easter"
        count={12}
      />
    </>
  );
}

/* ============================================================
   EID
   ============================================================ */

function EidOverlay() {
  const lanterns = Array.from(
    { length: 5 },
    (_, index) => index,
  );

  const stars = Array.from(
    { length: 18 },
    (_, index) => index,
  );

  return (
    <>
      <GlowField theme="eid" />

      <div className="eid-moon">
        <span />
      </div>

      <div className="eid-stars">
        {stars.map((index) => (
          <span
            key={index}
            style={
              {
                "--i": index,
                left: `${7 + ((index * 19) % 88)}%`,
                top: `${6 + ((index * 23) % 72)}%`,
              } as CSSProperties
            }
          />
        ))}
      </div>

      <div className="eid-lanterns">
        {lanterns.map((index) => (
          <span
            key={index}
            style={
              {
                "--i": index,
              } as CSSProperties
            }
          >
            <i />
            <b />
          </span>
        ))}
      </div>

      <FloatingParticles
        theme="eid"
        count={10}
      />
    </>
  );
}

/* ============================================================
   MUHARRAM
   ============================================================ */

function MuharramOverlay() {
  const stars = Array.from(
    { length: 16 },
    (_, index) => index,
  );

  return (
    <>
      <GlowField theme="muharram" />

      <div className="muharram-crescent">
        <span />
      </div>

      <div className="muharram-stars">
        {stars.map((index) => (
          <span
            key={index}
            style={
              {
                "--i": index,
                left: `${8 + ((index * 21) % 86)}%`,
                top: `${8 + ((index * 27) % 72)}%`,
              } as CSSProperties
            }
          />
        ))}
      </div>

      <div className="muharram-glass">
        <span />
        <span />
        <span />
      </div>

      <FloatingParticles
        theme="muharram"
        count={8}
      />
    </>
  );
}

function FestivalVisualLayer({ theme }: { theme: FestivalTheme }) {
  let content: ReactNode = null;

  switch (theme) {
    case "onam": content = <OnamOverlay />; break;
    case "vishu": content = <VishuOverlay />; break;
    case "diwali": content = <DiwaliOverlay />; break;
    case "christmas": content = <ChristmasOverlay />; break;
    case "new-year": content = <NewYearOverlay />; break;
    case "independence-day":
    case "republic-day":
      content = <TricolorOverlay theme={theme} />;
      break;
    case "easter":
      content = <EasterOverlay />;
      break;
    case "eid":
      content = <EidOverlay />;
      break;
    case "muharram":
      content = <MuharramOverlay />;
      break;
  }

  return (
    <div className={`festival-visual-layer festival-visual-${theme}`} aria-hidden="true">
      <FestivalGreeting theme={theme} />
      <div className={`festival-lens-haze festival-lens-haze-${theme}`} />
      {content}
    </div>
  );
}

/* ============================================================
   PROVIDER
   ============================================================ */

export function FestivalProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<FestivalState>(INITIAL_STATE);

  useEffect(() => {
    let cancelled = false;
    ensureFestivalStyles();

    async function loadFestival() {
      try {
        const { data, error } = await supabase.functions.invoke("festival-theme");
        if (cancelled) return;
        if (error) {
          console.error("Festival detection failed:", error);
          setState({ active: false, today: null, festival: null, loading: false });
          return;
        }

        const festival = data?.festival && typeof data.festival === "object" ? (data.festival as Festival) : null;

        setState({
          active: data?.active === true,
          today: typeof data?.today === "string" ? data.today : null,
          festival,
          loading: false,
        });
      } catch (error) {
        if (cancelled) return;
        console.error("Festival detection failed:", error);
        setState({ active: false, today: null, festival: null, loading: false });
      }
    }

    void loadFestival();
    const interval = window.setInterval(() => { void loadFestival(); }, 60 * 60 * 1000);
    const handleVisibility = () => { if (document.visibilityState === "visible") void loadFestival(); };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const body = document.body;

    ensureFestivalStyles();
    removeFestivalClasses(root);

    if (!state.active || !state.festival) {
      body.removeAttribute("data-festival-active");
      body.removeAttribute("data-festival-theme");
      return;
    }

    const festival = state.festival;
    const theme = getFestivalTheme(festival);

    if (!theme) return;

    const name = getFestivalName(festival);
    const animation = normalize(festival.animation);

    root.classList.add("festival-mode", `festival-${theme}`);
    if (name) root.classList.add(`festival-name-${normalize(name)}`);
    root.classList.add(`festival-theme-${theme}`);
    root.classList.add(`festival-animation-${animation || theme}`);

    root.setAttribute("data-festival", festival.id ?? theme);
    root.setAttribute("data-festival-theme", theme);
    root.setAttribute("data-festival-animation", animation || theme);

    body.setAttribute("data-festival-active", "true");
    body.setAttribute("data-festival-theme", theme);

    return () => {
      removeFestivalClasses(root);
      body.removeAttribute("data-festival-active");
      body.removeAttribute("data-festival-theme");
    };
  }, [state.active, state.festival]);

  const theme =
    state.active && state.festival
      ? getFestivalTheme(state.festival)
      : null;

  const location = useLocation();

  const isDashboard =
    location.pathname === "/" ||
    location.pathname === "/dashboard";

  return (
    <FestivalContext.Provider value={state}>
      {children}

      {theme && isDashboard ? (
        <div
          className="festival-portal"
          aria-hidden="true"
        >
          <FestivalVisualLayer theme={theme} />
        </div>
      ) : null}
    </FestivalContext.Provider>
  );
}

/* ============================================================
   HOOK
   ============================================================ */

export function useFestival() {
  return useContext(FestivalContext);
}

/* ============================================================
   CSS
   ============================================================ */

const FESTIVAL_CSS = `
/* ------------------------------------------------------------
   BASE
   ------------------------------------------------------------ */
.festival-portal {
  position: fixed;
  inset: 0;
  z-index: 999990;
  pointer-events: none;
  overflow: visible;
  isolation: isolate;
}
.festival-visual-layer { position: absolute; inset: 0; z-index: 0; pointer-events: none; overflow: visible; contain: none; }
.festival-mode { --festival-active: 1; }
body[data-festival-active="true"] { overflow-x: hidden; }

/* ------------------------------------------------------------
   GREETING
   ------------------------------------------------------------ */
.festival-greeting { position: absolute; z-index: 20; top: 1.15rem; left: 50%; display: flex; align-items: center; gap: 0.8rem; min-width: 15rem; padding: 0.55rem 0.9rem; transform: translateX(-50%); border: 1px solid rgba(15, 23, 42, 0.08); border-radius: 999px; background: rgba(255, 255, 255, 0.62); box-shadow: 0 10px 30px rgba(15, 23, 42, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.8); backdrop-filter: blur(16px) saturate(130%); -webkit-backdrop-filter: blur(16px) saturate(130%); animation: festival-greeting-in 900ms cubic-bezier(.2,.8,.2,1) both; }
.festival-greeting-copy { display: flex; flex-direction: column; align-items: center; gap: 0.08rem; min-width: 9rem; text-align: center; }
.festival-greeting-label { font-size: 0.52rem; line-height: 1; font-weight: 700; letter-spacing: 0.24em; text-transform: uppercase; opacity: 0.46; }
.festival-greeting strong { font-size: 0.78rem; line-height: 1.2; font-weight: 650; letter-spacing: -0.01em; }
.festival-greeting-line { width: 1.8rem; height: 1px; opacity: 0.34; background: currentColor; transform-origin: center; animation: festival-greeting-line 1.8s ease-in-out infinite; }

.festival-greeting-onam, .festival-greeting-vishu { color: #92400e; }
.festival-greeting-diwali { color: #9a3412; }
.festival-greeting-christmas { color: #166534; }
.festival-greeting-new-year { color: #6b21a8; }
.festival-greeting-independence-day, .festival-greeting-republic-day { color: #1d4ed8; }
.festival-greeting-easter { color: #a16207; }
.festival-greeting-eid { color: #047857; }
.festival-greeting-muharram { color: #334155; }

@keyframes festival-greeting-in { from { opacity: 0; transform: translate(-50%, -8px) scale(0.97); } to { opacity: 1; transform: translate(-50%, 0) scale(1); } }
@keyframes festival-greeting-line { 0%, 100% { opacity: 0.22; transform: scaleX(0.72); } 50% { opacity: 0.52; transform: scaleX(1); } }

/* ------------------------------------------------------------
   SURFACE & GLOBAL MOTION
   ------------------------------------------------------------ */
.festival-visual-layer::after { content: ""; position: absolute; inset: 0; z-index: 10; pointer-events: none; background: linear-gradient(180deg, rgba(255,255,255,0.025), transparent 20%, transparent 78%, rgba(15,23,42,0.018)); }
.festival-visual-layer { opacity: 0; animation: festival-layer-in 700ms ease-out forwards; }

@keyframes festival-layer-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes festival-live-glow { 0%, 100% { opacity: 0.08; transform: translate3d(0, 0, 0) scale(0.96); } 50% { opacity: 0.19; transform: translate3d(8px, -10px, 0) scale(1.04); } }
@keyframes festival-float { 0%, 100% { transform: translate3d(0, 0, 0); } 50% { transform: translate3d(0, -12px, 0); } }
@keyframes festival-pulse { 0%, 100% { opacity: 0.25; transform: scale(0.96); } 50% { opacity: 0.65; transform: scale(1.05); } }
@keyframes festival-twinkle { 0%, 100% { opacity: 0.15; transform: scale(0.7); } 50% { opacity: 0.9; transform: scale(1); } }
@keyframes festival-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
@keyframes festival-drift { from { transform: translate3d(0, -12vh, 0); } to { transform: translate3d(5vw, 112vh, 0); } }
@keyframes festival-flicker { 0%, 100% { opacity: 0.65; transform: scale(0.9); } 50% { opacity: 1; transform: scale(1.08); } }
@keyframes festival-shimmer { 0% { transform: translateX(-120%); } 100% { transform: translateX(120%); } }

/* ------------------------------------------------------------
   GLOW FIELDS & CORNERS
   ------------------------------------------------------------ */
.festival-glow-field { position: absolute; inset: 0; }
.festival-glow { position: absolute; width: 24rem; height: 24rem; border-radius: 999px; filter: blur(80px); opacity: 0.22; animation: festival-pulse 8s ease-in-out infinite; }
.festival-glow-a { top: -14rem; left: -10rem; }
.festival-glow-b { top: 18%; right: -16rem; animation-delay: -2.5s; }
.festival-glow-c { bottom: -18rem; left: 20%; animation-delay: -4.5s; }

.festival-glow-onam .festival-glow, .festival-glow-vishu .festival-glow { background: radial-gradient(circle, rgba(234, 179, 8, 0.55), transparent 68%); }
.festival-glow-diwali .festival-glow { background: radial-gradient(circle, rgba(251, 146, 60, 0.55), transparent 68%); }
.festival-glow-christmas .festival-glow { background: radial-gradient(circle, rgba(96, 165, 250, 0.48), transparent 68%); }
.festival-glow-new-year .festival-glow { background: radial-gradient(circle, rgba(192, 132, 252, 0.48), transparent 68%); }
.festival-glow-independence-day .festival-glow, .festival-glow-republic-day .festival-glow { background: radial-gradient(circle, rgba(14, 165, 233, 0.38), transparent 68%); }

.festival-corners { position: absolute; inset: 0; }
.festival-corners span { position: absolute; width: 8rem; height: 8rem; border-radius: 999px; filter: blur(32px); opacity: 0.14; animation: festival-pulse 9s ease-in-out infinite; }
.festival-corners span:nth-child(1) { top: -4rem; left: -3rem; }
.festival-corners span:nth-child(2) { top: -4rem; right: -3rem; animation-delay: -2s; }
.festival-corners span:nth-child(3) { bottom: -4rem; left: -3rem; animation-delay: -4s; }
.festival-corners span:nth-child(4) { right: -3rem; bottom: -4rem; animation-delay: -6s; }

.festival-corners-onam span, .festival-corners-vishu span { background: rgba(234, 179, 8, 0.7); }
.festival-corners-diwali span { background: rgba(249, 115, 22, 0.7); }
.festival-corners-christmas span { background: rgba(59, 130, 246, 0.65); }
.festival-corners-new-year span { background: rgba(168, 85, 247, 0.65); }
.festival-corners-independence-day span, .festival-corners-republic-day span { background: rgba(20, 184, 166, 0.55); }

/* ------------------------------------------------------------
   PHOTOGRAPHIC DEPTH / LENS HAZE
   ------------------------------------------------------------ */
.festival-lens-haze { position: absolute; inset: -12%; z-index: 0; pointer-events: none; opacity: 0.28; filter: blur(30px); transform: translateZ(0); animation: festival-lens-breathe 12s ease-in-out infinite; }
@keyframes festival-lens-breathe { 0%, 100% { opacity: 0.2; transform: scale(0.985); } 50% { opacity: 0.34; transform: scale(1.018); } }

/* ------------------------------------------------------------
   REALISTIC PARTICLE ENGINE
   ------------------------------------------------------------ */
.festival-particles { perspective: 900px; transform-style: preserve-3d; pointer-events: none; overflow: hidden; position: absolute; inset: 0;}
.festival-particles span { --particle-size: 3px; --particle-scale: 1; --particle-depth: 0.7; --particle-drift: 0px; --particle-blur: 0px; --particle-rotation: 0deg; width: var(--particle-size); height: var(--particle-size); border-radius: 50%; opacity: 0; transform: translate3d(0, 0, 0) scale(calc(var(--particle-scale) * var(--particle-depth))); filter: blur(var(--particle-blur)); will-change: transform, opacity, filter; animation: realistic-particle-float 8s cubic-bezier(.22,.61,.36,1) infinite; }
.festival-particles span::before, .festival-particles span::after { content: ""; position: absolute; inset: -70%; border-radius: 50%; pointer-events: none; }
.festival-particles span::before { opacity: 0.24; filter: blur(2.5px); background: currentColor; }
.festival-particles span::after { inset: 25%; opacity: 0.82; background: radial-gradient(circle at 35% 30%, rgba(255,255,255,0.98) 0 14%, rgba(255,255,255,0.28) 32%, transparent 70%); mix-blend-mode: screen; }

.festival-particles-onam span, .festival-particles-vishu span { color: rgba(236, 174, 61, 0.92); box-shadow: 0 0 calc(5px + var(--particle-size)) rgba(245,158,11,0.24); }
.festival-particles-diwali span { color: rgba(251, 146, 60, 0.95); box-shadow: 0 0 calc(4px + var(--particle-size) * 1.6) rgba(249,115,22,0.36); animation-name: realistic-ember-float; }
.festival-particles-christmas span { color: rgba(219,234,254,0.95); box-shadow: 0 0 calc(3px + var(--particle-size)) rgba(191,219,254,0.28); animation-name: realistic-snow-float; }
.festival-particles-new-year span { color: rgba(233,213,255,0.95); box-shadow: 0 0 calc(6px + var(--particle-size) * 1.8) rgba(168,85,247,0.24); animation-name: realistic-bokeh-float; }
.festival-particles-independence-day span, .festival-particles-republic-day span { color: rgba(255,255,255,0.9); box-shadow: 0 0 calc(4px + var(--particle-size)) rgba(255,255,255,0.18); animation-name: realistic-fleck-float; }

@keyframes realistic-particle-float { 0% { opacity: 0; transform: translate3d(calc(var(--particle-drift) * -0.35), 10px, 0) rotate(var(--particle-rotation)) scale(calc(var(--particle-scale) * var(--particle-depth) * 0.72)); } 18% { opacity: calc(0.22 + var(--particle-depth) * 0.52); } 52% { opacity: calc(0.12 + var(--particle-depth) * 0.58); transform: translate3d(var(--particle-drift), -16px, 30px) rotate(calc(var(--particle-rotation) * -0.7)) scale(calc(var(--particle-scale) * var(--particle-depth))); } 100% { opacity: 0; transform: translate3d(calc(var(--particle-drift) * -0.7), -42px, 0) rotate(calc(var(--particle-rotation) * 1.4)) scale(calc(var(--particle-scale) * var(--particle-depth) * 0.82)); } }
@keyframes realistic-ember-float { 0% { opacity: 0; transform: translate3d(0, 8px, 0) scale(0.55); } 25% { opacity: 0.95; } 48% { opacity: 0.46; transform: translate3d(calc(var(--particle-drift) * 0.55), -18px, 20px) scale(1.05); } 100% { opacity: 0; transform: translate3d(calc(var(--particle-drift) * -0.8), -58px, 0) scale(0.38); } }
@keyframes realistic-snow-float { 0% { opacity: 0; transform: translate3d(0, -16px, 0) rotate(0deg) scale(calc(var(--particle-scale) * var(--particle-depth) * 0.7)); } 50% { opacity: calc(0.22 + var(--particle-depth) * 0.62); transform: translate3d(var(--particle-drift), 36px, 20px) rotate(75deg) scale(calc(var(--particle-scale) * var(--particle-depth))); } 100% { opacity: 0; transform: translate3d(calc(var(--particle-drift) * -0.55), 94px, 0) rotate(160deg) scale(calc(var(--particle-scale) * var(--particle-depth) * 0.9)); } }
@keyframes realistic-bokeh-float { 0%, 100% { opacity: 0; transform: translate3d(0, 10px, 0) scale(0.55); } 50% { opacity: calc(0.2 + var(--particle-depth) * 0.5); transform: translate3d(var(--particle-drift), -12px, 40px) scale(1.18); } }
@keyframes realistic-fleck-float { 0% { opacity: 0; transform: translate3d(0, 12px, 0) rotate(0deg) scale(0.7); } 55% { opacity: calc(0.08 + var(--particle-depth) * 0.5); transform: translate3d(var(--particle-drift), -22px, 18px) rotate(90deg) scale(1); } 100% { opacity: 0; transform: translate3d(calc(var(--particle-drift) * -0.45), -52px, 0) rotate(180deg) scale(0.65); } }


/* ------------------------------------------------------------
   VISHU — REALISTIC BRASS & KANI
   ------------------------------------------------------------ */
.vishu-sunrise { position: absolute; left: 50%; bottom: -18rem; width: 32rem; height: 32rem; transform: translateX(-50%); border-radius: 999px; background: radial-gradient(circle, rgba(251,191,36,0.32), transparent 68%); filter: blur(8px); animation: festival-pulse 8s ease-in-out infinite; }
.vishu-gold-line { position: absolute; left: 8%; right: 8%; bottom: 4rem; height: 1px; background: linear-gradient(90deg, transparent, rgba(217,119,6,0.4), transparent); }

.vishu-lamp { position: absolute; right: 5rem; bottom: 2.5rem; width: 5rem; height: 10rem; animation: festival-float 5s ease-in-out infinite; filter: drop-shadow(0 15px 15px rgba(0,0,0,0.2)); }
.vishu-flame { position: absolute; top: 0; left: 50%; width: 1.2rem; height: 2.2rem; transform: translateX(-50%) rotate(45deg); border-radius: 70% 30% 65% 35%; background: linear-gradient(135deg, #ffffff, #facc15, #ea580c); box-shadow: 0 0 25px rgba(245,158,11,0.8), inset 0 0 5px rgba(255,255,255,0.8); animation: festival-flicker 1.5s infinite alternate; }
.vishu-flame span { position: absolute; inset: 0.25rem; border-radius: inherit; background: #fff; box-shadow: 0 0 5px #fff; }
.vishu-bowl { position: absolute; top: 2.2rem; left: 50%; width: 4rem; height: 1.4rem; transform: translateX(-50%); border-radius: 50%; background: radial-gradient(ellipse at top, #fde047, #ca8a04 40%, #713f12); box-shadow: inset 0 -2px 5px rgba(0,0,0,0.5), 0 5px 5px rgba(0,0,0,0.3); }
.vishu-neck { position: absolute; top: 3.3rem; left: 50%; width: 0.6rem; height: 3.8rem; transform: translateX(-50%); border-radius: 999px; background: linear-gradient(90deg, #451a03, #eab308 30%, #fef08a 50%, #eab308 70%, #451a03); box-shadow: inset 0 0 4px rgba(0,0,0,0.5); }
.vishu-body { position: absolute; left: 50%; bottom: 1rem; width: 4.5rem; height: 4rem; transform: translateX(-50%); }
.vishu-body span { position: absolute; left: 50%; width: 3.2rem; height: 0.7rem; transform: translateX(-50%); border-radius: 50%; background: linear-gradient(90deg, #451a03, #eab308 20%, #fef08a 50%, #eab308 80%, #451a03); box-shadow: 0 2px 3px rgba(0,0,0,0.4); }
.vishu-body span:nth-child(1) { top: 0; }
.vishu-body span:nth-child(2) { top: 1.1rem; width: 4rem; }
.vishu-body span:nth-child(3) { top: 2.2rem; width: 4.5rem; }
.vishu-base { position: absolute; bottom: 0; left: 50%; width: 5rem; height: 0.8rem; transform: translateX(-50%); border-radius: 50%; background: linear-gradient(90deg, #451a03, #ca8a04, #fef08a, #ca8a04, #451a03); box-shadow: 0 4px 6px rgba(0,0,0,0.4); }

.vishukkani { position: absolute; left: 5rem; bottom: 2rem; width: 15rem; height: 9rem; animation: festival-float 6s ease-in-out infinite; animation-delay: -2s; filter: drop-shadow(0 20px 20px rgba(0,0,0,0.25)); }
.vishukkani-tray { position: absolute; inset: 0; border: 0.5rem solid transparent; border-radius: 45% 45% 50% 50%; background: radial-gradient(ellipse at center, #fef08a, #ca8a04 70%, #713f12) border-box; -webkit-mask: linear-gradient(#fff 0 0) padding-box, linear-gradient(#fff 0 0); -webkit-mask-composite: destination-out; mask-composite: exclude; box-shadow: inset 0 -4px 10px rgba(0,0,0,0.4), 0 10px 20px rgba(0,0,0,0.3); }
.vishukkani-tray::before { content: ""; position: absolute; inset: -0.5rem; border-radius: inherit; background: linear-gradient(135deg, #fef08a, #b45309, #fde047); z-index: -1; }
.vishukkani-rice { position: absolute; inset: 1rem; border-radius: 45%; background: radial-gradient(circle, #fff7ed 0 30%, #e7e5e4 45%, transparent 46%); opacity: 0.95; box-shadow: inset 0 2px 5px rgba(0,0,0,0.1); }

.kani-fruit, .kani-cucumber, .kani-coin { position: absolute; z-index: 2; border-radius: 999px; box-shadow: 2px 4px 6px rgba(0,0,0,0.3), inset -2px -2px 5px rgba(0,0,0,0.2); }
.kani-fruit { width: 1.7rem; height: 1.7rem; background: radial-gradient(circle at 35% 30%, #fef3c7, #eab308 50%, #713f12); }
.kani-fruit-a { left: 3rem; top: 2.1rem; } .kani-fruit-b { left: 5.1rem; top: 1.4rem; } .kani-fruit-c { right: 3.3rem; top: 2rem; }
.kani-cucumber { width: 3rem; height: 1.2rem; background: linear-gradient(110deg, #14532d, #4ade80 40%, #166534 80%); }
.kani-cucumber-a { left: 4rem; bottom: 1.6rem; transform: rotate(-10deg); } .kani-cucumber-b { right: 3.6rem; bottom: 1.4rem; transform: rotate(12deg); }
.kani-coin { width: 1rem; height: 1rem; background: radial-gradient(circle at 30% 30%, #fef08a, #ca8a04); border: 1px solid #713f12; box-shadow: 1px 2px 2px rgba(0,0,0,0.4); }
.kani-coin-a { left: 7rem; top: 3.6rem; } .kani-coin-b { left: 8.4rem; top: 4rem; }

.kani-mirror { position: absolute; z-index: 3; right: 1.2rem; bottom: 1.1rem; width: 2.8rem; height: 3.5rem; border-radius: 0.8rem; background: linear-gradient(135deg, #d97706, #fde047, #92400e); transform: rotate(8deg); box-shadow: 3px 5px 8px rgba(0,0,0,0.4); padding: 0.3rem; }
.kani-mirror span { display: block; width: 100%; height: 100%; border-radius: 0.4rem; background: linear-gradient(135deg, rgba(255,255,255,0.9), rgba(186,230,253,0.8) 40%, rgba(255,255,255,0.9)); box-shadow: inset 0 0 10px rgba(0,0,0,0.2); border: 1px solid rgba(255,255,255,0.6); }

/* ------------------------------------------------------------
   DIWALI — REALISTIC TERRACOTTA & VOLUMETRIC LIGHT
   ------------------------------------------------------------ */
.diwali-string { position: absolute; top: 2.5rem; left: 5%; right: 5%; height: 4rem; border-top: 2px solid rgba(146,64,14,0.4); transform: rotate(2deg); filter: drop-shadow(0 5px 5px rgba(0,0,0,0.2)); }
.diwali-string span { position: absolute; top: -0.35rem; left: calc(var(--i) * 5.55%); width: 0.65rem; height: 0.95rem; border-radius: 50%; background: radial-gradient(circle at 30% 30%, #ffffff, #facc15 60%, #ca8a04); box-shadow: 0 0 15px rgba(250,204,21,0.9), inset 0 0 3px rgba(255,255,255,0.8); animation: festival-flicker 1.8s ease-in-out infinite; animation-delay: calc(var(--i) * -0.13s); }

.diwali-diyas { position: absolute; inset: 0; }
.diya { position: absolute; bottom: 2.8rem; width: 3.7rem; height: 4.8rem; animation: festival-float 4.5s ease-in-out infinite; filter: drop-shadow(0 15px 15px rgba(0,0,0,0.3)); }
.diya-1 { left: 5%; } .diya-2 { left: 16%; animation-delay: -1s; } .diya-3 { left: 27%; animation-delay: -2s; } .diya-4 { left: 38%; animation-delay: -3s; }
.diya-5 { right: 38%; animation-delay: -0.7s; } .diya-6 { right: 27%; animation-delay: -1.7s; } .diya-7 { right: 16%; animation-delay: -2.7s; } .diya-8 { right: 5%; animation-delay: -3.7s; }

.diya-flame { position: absolute; top: 0; left: 50%; width: 1.2rem; height: 2rem; transform: translateX(-50%) rotate(45deg); border-radius: 70% 30% 65% 35%; background: linear-gradient(135deg, #ffffff, #facc15 40%, #ea580c); box-shadow: 0 0 25px rgba(249,115,22,0.85); animation: festival-flicker 1.2s ease-in-out infinite alternate; }
.diya-flame span { position: absolute; inset: 0.2rem; border-radius: inherit; background: #fff; box-shadow: 0 0 6px #fff; }
.diya-wick { position: absolute; top: 1.6rem; left: 50%; width: 0.25rem; height: 0.6rem; transform: translateX(-50%); background: #431407; border-radius: 2px; }
.diya-bowl { position: absolute; left: 50%; bottom: 0; width: 3.8rem; height: 1.5rem; transform: translateX(-50%); border-radius: 50%; background: radial-gradient(ellipse at 50% 20%, #ea580c, #9a3412 60%, #431407); box-shadow: inset 0 -3px 6px rgba(0,0,0,0.6), 0 6px 8px rgba(0,0,0,0.4), inset 0 2px 2px rgba(255,165,0,0.3); }

.diwali-sparkles { position: absolute; inset: 0; }
.diwali-sparkles span { position: absolute; left: calc(var(--i) * 37.2%); top: calc(var(--i) * 19.7%); width: 0.45rem; height: 0.45rem; border-radius: 50%; background: #ffffff; box-shadow: 0 0 12px #facc15, 0 0 20px #ea580c; animation: festival-twinkle 3.2s ease-in-out infinite; animation-delay: calc(var(--i) * -0.17s); }

/* ------------------------------------------------------------
   CHRISTMAS — LAYERED 3D TREE & VOLUMETRIC GLOW
   ------------------------------------------------------------ */
.christmas-garland { position: absolute; top: 2.5rem; left: 5%; right: 5%; height: 3.5rem; border-top: 3px solid rgba(21,128,61,0.4); transform: rotate(-2deg); filter: drop-shadow(0 5px 8px rgba(0,0,0,0.3)); }
.christmas-garland span { position: absolute; left: calc(var(--i) * 4.7%); top: -0.3rem; width: 0.55rem; height: 0.75rem; border-radius: 50%; background: radial-gradient(circle at 30% 30%, #fca5a5, #dc2626 60%, #7f1d1d); box-shadow: 0 0 12px rgba(220,38,38,0.8), inset 0 0 3px rgba(255,255,255,0.5); animation: festival-flicker 1.8s ease-in-out infinite; animation-delay: calc(var(--i) * -0.11s); }

.christmas-tree { position: absolute; right: 4rem; bottom: -1rem; width: 17rem; height: 24rem; animation: festival-float 7s ease-in-out infinite; filter: drop-shadow(0 20px 25px rgba(0,0,0,0.3)); }
.christmas-star { position: absolute; top: 0; left: 50%; width: 2.8rem; height: 2.8rem; transform: translateX(-50%) rotate(45deg); background: radial-gradient(circle, #fef08a, #eab308); clip-path: polygon(50% 0, 61% 37%, 100% 50%, 61% 63%, 50% 100%, 39% 63%, 0 50%, 39% 37%); filter: drop-shadow(0 0 20px rgba(250,204,21,0.9)); z-index: 10; }
.tree-layer { position: absolute; left: 50%; transform: translateX(-50%); background: linear-gradient(135deg, #22c55e, #15803d 40%, #064e3b); clip-path: polygon(50% 0, 100% 100%, 0 100%); box-shadow: inset 0 -10px 15px rgba(0,0,0,0.4); }
.tree-layer-a { top: 4rem; width: 10rem; height: 8rem; z-index: 3; }
.tree-layer-b { top: 8.2rem; width: 13.5rem; height: 10rem; z-index: 2; }
.tree-layer-c { top: 13rem; width: 17rem; height: 11rem; z-index: 1; }
.tree-trunk { position: absolute; bottom: 0; left: 50%; width: 2.4rem; height: 3.2rem; transform: translateX(-50%); background: linear-gradient(90deg, #451a03, #78350f, #451a03); border-radius: 0.3rem; box-shadow: inset 0 5px 10px rgba(0,0,0,0.5); }

.tree-lights { position: absolute; inset: 4.5rem 2rem 2rem; z-index: 4; }
.tree-lights span { position: absolute; left: calc(var(--i) * 23.4%); top: calc(15% + (var(--i) * 7%)); width: 0.5rem; height: 0.5rem; border-radius: 50%; background: radial-gradient(circle, #ffffff, #fef08a); box-shadow: 0 0 12px rgba(254,243,199,1); animation: festival-flicker 1.6s ease-in-out infinite alternate; animation-delay: calc(var(--i) * -0.12s); }

.snow-field { position: absolute; inset: 0; perspective: 800px; }
.snow-field span { position: absolute; top: -2rem; color: transparent; background: radial-gradient(circle, #fff 0%, rgba(255,255,255,0.8) 50%, transparent 100%); filter: blur(var(--snow-blur)); box-shadow: 0 0 calc(3px + var(--snow-size)) rgba(255,255,255,0.5); animation: realistic-snowfall linear infinite; will-change: transform, opacity; }
@keyframes realistic-snowfall { 0% { opacity: 0; transform: translate3d(calc(var(--snow-drift) * -0.5), -8vh, 0) rotate(var(--snow-rotation)) scale(calc(0.62 + var(--snow-depth) * 0.58)); } 12% { opacity: calc(0.16 + var(--snow-depth) * 0.72); } 50% { opacity: calc(0.22 + var(--snow-depth) * 0.68); } 100% { opacity: 0; transform: translate3d(var(--snow-drift), 116vh, 0) rotate(calc(var(--snow-rotation) + 180deg)) scale(calc(0.62 + var(--snow-depth) * 0.58)); } }

/* ------------------------------------------------------------
   NEW YEAR — 3D METALLIC CONFETTI
   ------------------------------------------------------------ */
.new-year-radial { position: absolute; left: 50%; top: 50%; width: 34rem; height: 34rem; transform: translate(-50%, -50%); border-radius: 50%; border: 1px solid rgba(168,85,247,0.3); box-shadow: 0 0 100px rgba(168,85,247,0.2), inset 0 0 80px rgba(59,130,246,0.15); animation: festival-spin 32s linear infinite; }
.new-year-radial::before, .new-year-radial::after { content: ""; position: absolute; inset: 10%; border-radius: 50%; border: 2px dashed rgba(217,70,239,0.25); }
.new-year-radial::after { inset: 22%; border-color: rgba(59,130,246,0.3); }

.new-year-sparkles, .new-year-confetti { position: absolute; inset: 0; perspective: 1000px; }
.new-year-sparkles span { position: absolute; left: calc(var(--i) * 17.1%); top: calc(var(--i) * 31.7%); width: 0.6rem; height: 0.6rem; border-radius: 50%; background: #ffffff; box-shadow: 0 0 15px #d946ef, 0 0 25px #3b82f6; animation: festival-twinkle 3.5s ease-in-out infinite; animation-delay: calc(var(--i) * -0.14s); }

.new-year-confetti span { position: absolute; left: calc(var(--i) * 13.9%); top: -1rem; width: 0.4rem; height: 1rem; border-radius: 0.1rem; background: linear-gradient(135deg, #fbbf24, #f59e0b, #d97706); box-shadow: 0 2px 5px rgba(0,0,0,0.2); animation: realistic-confetti-fall 7s linear infinite; animation-delay: calc(var(--i) * -0.23s); transform-style: preserve-3d; }
.new-year-confetti span:nth-child(2n) { background: linear-gradient(135deg, #e9d5ff, #c084fc, #9333ea); }
.new-year-confetti span:nth-child(3n) { background: linear-gradient(135deg, #e2e8f0, #94a3b8, #64748b); }

@keyframes realistic-confetti-fall { 0% { opacity: 0; transform: translate3d(0, -10vh, 0) rotateX(0deg) rotateY(0deg); } 10% { opacity: 1; } 90% { opacity: 1; } 100% { opacity: 0; transform: translate3d(8vw, 110vh, 0) rotateX(var(--spinX)) rotateY(var(--spinY)); } }

.new-year-orbit { position: absolute; left: 50%; top: 50%; width: 24rem; height: 24rem; transform: translate(-50%, -50%); border-radius: 50%; border: 1px solid rgba(255,255,255,0.2); animation: festival-spin 20s linear infinite; }
.new-year-orbit span { position: absolute; width: 0.8rem; height: 0.8rem; border-radius: 50%; background: radial-gradient(circle, #ffffff, #d8b4fe); box-shadow: 0 0 15px rgba(255,255,255,1); }
.new-year-orbit span:nth-child(1) { top: -0.4rem; left: 50%; } .new-year-orbit span:nth-child(2) { right: -0.4rem; top: 50%; } .new-year-orbit span:nth-child(3) { bottom: -0.4rem; left: 50%; }

/* ------------------------------------------------------------
   INDIAN NATIONAL DAYS — SILK TRICOLOR & METALLIC CHAKRA
   ------------------------------------------------------------ */
.tricolor-ribbons { position: absolute; inset: 0; overflow: hidden; perspective: 1000px; }
.tricolor-ribbons span { position: absolute; left: -10%; width: 120%; height: 5rem; transform: rotate(-4deg); filter: blur(0.5px); opacity: 0.8; box-shadow: 0 10px 20px rgba(0,0,0,0.1); }
/* Layered gradients to simulate folded silk */
.tricolor-ribbons span:nth-child(1) { top: 15%; background: linear-gradient(to bottom, rgba(0,0,0,0.05), transparent 30%, transparent 70%, rgba(0,0,0,0.1)), linear-gradient(90deg, rgba(255,153,51,0.1), rgba(255,153,51,0.6) 20%, rgba(255,153,51,0.9) 50%, rgba(255,153,51,0.6) 80%, rgba(255,153,51,0.1)); }
.tricolor-ribbons span:nth-child(2) { top: calc(15% + 5rem); background: linear-gradient(to bottom, rgba(0,0,0,0.05), transparent 30%, transparent 70%, rgba(0,0,0,0.1)), linear-gradient(90deg, rgba(255,255,255,0.1), rgba(255,255,255,0.7) 20%, rgba(255,255,255,1) 50%, rgba(255,255,255,0.7) 80%, rgba(255,255,255,0.1)); z-index: 2; }
.tricolor-ribbons span:nth-child(3) { top: calc(15% + 10rem); background: linear-gradient(to bottom, rgba(0,0,0,0.05), transparent 30%, transparent 70%, rgba(0,0,0,0.1)), linear-gradient(90deg, rgba(19,136,8,0.1), rgba(19,136,8,0.6) 20%, rgba(19,136,8,0.9) 50%, rgba(19,136,8,0.6) 80%, rgba(19,136,8,0.1)); z-index: 1; }

.tricolor-independence-day span { animation: realistic-silk-shimmer 12s ease-in-out infinite alternate; }
.tricolor-republic-day span { animation: realistic-silk-shimmer 14s ease-in-out infinite alternate; }
@keyframes realistic-silk-shimmer { 0% { transform: rotate(-4deg) translateY(0px) scaleY(1); } 50% { transform: rotate(-3deg) translateY(-10px) scaleY(1.05); } 100% { transform: rotate(-5deg) translateY(10px) scaleY(0.95); } }

.ashoka-chakra { position: absolute; bottom: 3rem; width: 12rem; height: 12rem; opacity: 0.15; animation: festival-spin 30s linear infinite; filter: drop-shadow(0 5px 10px rgba(0,0,0,0.3)); }
.ashoka-chakra-left { left: 2rem; } .ashoka-chakra-right { right: 2rem; animation-direction: reverse; }
.chakra-ring { position: absolute; inset: 0; border: 6px solid #000080; border-radius: 50%; box-shadow: inset 0 2px 5px rgba(0,0,0,0.5), 0 2px 5px rgba(0,0,0,0.5); background: radial-gradient(circle, transparent 95%, rgba(0,0,128,0.2) 100%); }
.chakra-ring span { position: absolute; left: 50%; top: 50%; width: 3px; height: 5.8rem; transform: translate(-50%, -50%) rotate(calc(var(--i) * 15deg)); transform-origin: center; background: linear-gradient(90deg, #000040, #000080 50%, #000040); clip-path: polygon(50% 0%, 100% 10%, 60% 100%, 40% 100%, 0% 10%); }
.chakra-center { position: absolute; left: 50%; top: 50%; width: 1.2rem; height: 1.2rem; transform: translate(-50

/* ------------------------------------------------------------
   ONAM FLOWER STREAM — FINAL VISIBILITY
   ------------------------------------------------------------ */

.onam-falling-flowers {
  position: fixed !important;
  top: 0 !important;
  right: 0 !important;
  width: min(360px, 34vw) !important;
  height: 58vh !important;
  z-index: 999999 !important;
  display: block !important;
  visibility: visible !important;
  opacity: 1 !important;
  overflow: visible !important;
}

.onam-falling-flowers .falling-flower {
  display: block !important;
  visibility: visible !important;
  animation-play-state: running !important;
}

@media (max-width: 900px) {
  .onam-falling-flowers {
    width: 230px !important;
    height: 54vh !important;
  }
}

@media (max-width: 640px) {
  .onam-falling-flowers {
    width: 190px !important;
    height: 48vh !important;
  }
}

%, -50%); border-radius: 50%; background: radial-gradient(circle at 30% 30%, #4169e1, #000080); box-shadow: 0 2px 4px rgba(0,0,0,0.5); }

.tricolor-particles { position: absolute; inset: 0; }
.tricolor-particles span { position: absolute; width: 0.5rem; height: 0.5rem; border-radius: 50%; background: radial-gradient(circle, #ffffff, #e2e8f0); box-shadow: 0 2px 4px rgba(0,0,0,0.2); animation: festival-float 5s ease-in-out infinite; }
.tricolor-particles span:nth-child(2n) { background: radial-gradient(circle, #ff9933, #e67300); }
.tricolor-particles span:nth-child(3n) { background: radial-gradient(circle, #138808, #0a5c04); }

/* ------------------------------------------------------------
   RESPONSIVE & REDUCED MOTION & DARK MODE
   ------------------------------------------------------------ */
@media (max-width: 900px) {
  .onam-falling-flowers {
    width: 220px;
    height: 56vh;
    z-index: 300;
    overflow: visible;
  }
  .vishu-lamp { right: 2rem; transform: scale(0.8); }
  .vishukkani { left: 2rem; transform: scale(0.8); }
  .christmas-tree { right: 1rem; transform: scale(0.8); }
}

@media (prefers-reduced-motion: reduce) {

}

.dark .onam-title-mark { color: rgba(253,230,138,0.25); }
.dark .onam-golden-line { background: linear-gradient(90deg, transparent, rgba(253,230,138,0.28), transparent); }
.dark .festival-corners-onam span, .dark .festival-corners-vishu span { opacity: 0.2; }

/* ------------------------------------------------------------
   ONAM — CONTINUOUS REALISTIC FLOWERS
   ------------------------------------------------------------ */

.onam-falling-flowers-js {
  position: fixed;
  top: 0;
  right: 0;
  width: min(360px, 34vw);
  height: 390px;
  z-index: 999999;
  pointer-events: none;
  overflow: visible;
}

.js-falling-flower {
  position: absolute;
  left: 0;
  top: 0;
  width: var(--size);
  height: var(--size);
  display: block;
  opacity: 0;
  will-change:
    transform,
    opacity,
    filter;
}

.js-flower-petal {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 72%;
  height: 42%;
  display: block;
  border-radius:
    54% 46% 62% 38% /
    63% 57% 43% 37%;
  transform-origin: 7% 50%;
  background:
    radial-gradient(
      ellipse at 22% 25%,
      rgba(255,255,255,0.82) 0 7%,
      transparent 21%
    ),
    linear-gradient(
      145deg,
      #fff9dc 0%,
      #f8d75d 30%,
      #ee962d 64%,
      #aa5426 100%
    );
  box-shadow:
    inset 1px 1px 2px
      rgba(255,255,255,0.34),
    inset -2px -3px 3px
      rgba(92,39,10,0.15);
}

.js-flower-petal::after {
  content: "";
  position: absolute;
  left: 10%;
  top: 50%;
  width: 72%;
  height: 1px;
  border-radius: 999px;
  background:
    linear-gradient(
      90deg,
      transparent,
      rgba(255,255,255,0.4),
      transparent
    );
}

.js-flower-petal-1 {
  transform:
    translate(-3%,-50%)
    rotate(0deg);
}

.js-flower-petal-2 {
  transform:
    translate(-3%,-50%)
    rotate(60deg);
}

.js-flower-petal-3 {
  transform:
    translate(-3%,-50%)
    rotate(120deg);
}

.js-flower-petal-4 {
  transform:
    translate(-3%,-50%)
    rotate(180deg);
}

.js-flower-petal-5 {
  transform:
    translate(-3%,-50%)
    rotate(240deg);
}

.js-flower-petal-6 {
  transform:
    translate(-3%,-50%)
    rotate(300deg);
}

.js-flower-1 .js-flower-petal {
  background:
    radial-gradient(
      ellipse at 22% 25%,
      rgba(255,255,255,0.8) 0 7%,
      transparent 21%
    ),
    linear-gradient(
      145deg,
      #fff1d7,
      #f4c84b 31%,
      #df744b 67%,
      #a83243 100%
    );
}

.js-flower-2 .js-flower-petal {
  background:
    linear-gradient(
      145deg,
      #fffde9,
      #f0dc83 40%,
      #e0a03b 74%,
      #9e642b 100%
    );
}

.js-flower-3 .js-flower-petal {
  background:
    linear-gradient(
      145deg,
      #fff7df,
      #f3d45e 31%,
      #ea842d 67%,
      #a64f27 100%
    );
}

.js-flower-4 .js-flower-petal {
  background:
    linear-gradient(
      145deg,
      #fff5df,
      #efc84f 29%,
      #d86a49 66%,
      #9d3142 100%
    );
}

.js-flower-center {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 21%;
  height: 21%;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  background:
    radial-gradient(
      circle at 30% 25%,
      #fff9c7 0 14%,
      #dfa43c 40%,
      #8f4d24 100%
    );
  box-shadow:
    inset 1px 1px 1px
      rgba(255,255,255,0.28),
    0 0 5px
      rgba(116,59,15,0.22);
}

.js-flower-highlight {
  position: absolute;
  left: 19%;
  top: 19%;
  width: 23%;
  height: 10%;
  border-radius: 999px;
  background:
    rgba(255,255,255,0.42);
  filter: blur(1.3px);
  transform: rotate(-24deg);
}

@media (max-width: 900px) {
  .onam-falling-flowers-js {
    width: 230px;
    height: 360px;
  }
}

@media (max-width: 640px) {
  .onam-falling-flowers-js {
    width: 190px;
    height: 330px;
  }
}


/* ------------------------------------------------------------
   EASTER
   ------------------------------------------------------------ */

.festival-greeting-easter { color: #a16207; }

.easter-bloom-haze {
  position: absolute;
  inset: 16% 12% 18%;
  border-radius: 50%;
  background:
    radial-gradient(
      ellipse,
      rgba(253, 224, 71, 0.11),
      transparent 65%
    );
  filter: blur(34px);
  animation:
    festival-live-glow
    8s
    ease-in-out
    infinite;
}

.easter-eggs {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.easter-eggs span {
  position: absolute;
  left: var(--x);
  top: var(--y);
  width: clamp(13px, 1.3vw, 20px);
  height: clamp(17px, 1.7vw, 26px);
  border-radius: 52% 48% 46% 54%;
  background:
    linear-gradient(
      145deg,
      #fffdf5 0%,
      #fde68a 48%,
      #f59e0b 100%
    );
  box-shadow:
    inset 1px 1px 3px rgba(255,255,255,0.55),
    0 4px 12px rgba(120, 53, 15, 0.08);
  opacity: 0.7;
  animation:
    easter-egg-float
    calc(7s + var(--i) * .37s)
    ease-in-out
    calc(var(--i) * -.55s)
    infinite;
}

.easter-eggs span:nth-child(2n) {
  background:
    linear-gradient(
      145deg,
      #fff7fb,
      #fbcfe8 55%,
      #ec4899
    );
}

.easter-eggs span:nth-child(3n) {
  background:
    linear-gradient(
      145deg,
      #f0fdf4,
      #bbf7d0 52%,
      #22c55e
    );
}

.easter-petals {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.easter-petals span {
  position: absolute;
  width: 7px;
  height: 16px;
  border-radius: 80% 20% 80% 20%;
  transform: rotate(calc(var(--i) * 37deg));
  background:
    linear-gradient(
      135deg,
      #ffffff,
      #fde68a 52%,
      #f59e0b
    );
  opacity: 0.35;
  animation:
    festival-float
    calc(5.5s + var(--i) * .23s)
    ease-in-out
    calc(var(--i) * -.4s)
    infinite;
}

@keyframes easter-egg-float {
  0%, 100% {
    transform:
      translate3d(0,0,0)
      rotate(-3deg);
  }

  50% {
    transform:
      translate3d(0,-8px,0)
      rotate(4deg);
  }
}

/* ------------------------------------------------------------
   EID
   ------------------------------------------------------------ */

.festival-greeting-eid { color: #047857; }

.eid-moon {
  position: absolute;
  top: 8%;
  right: 4%;
  width: clamp(58px, 5.8vw, 86px);
  aspect-ratio: 1;
  border-radius: 50%;
  background:
    radial-gradient(
      circle at 32% 30%,
      rgba(255,255,255,0.9),
      transparent 13%
    ),
    linear-gradient(
      145deg,
      #fff7c2,
      #f1c453 54%,
      #b7791f 100%
    );
  box-shadow:
    0 10px 28px rgba(120, 53, 15, 0.08);
  animation:
    festival-float
    7s
    ease-in-out
    infinite;
}

.eid-moon span {
  position: absolute;
  width: 82%;
  height: 82%;
  top: -8%;
  right: -9%;
  border-radius: 50%;
  background:
    rgba(255,255,255,0.96);
}

.eid-stars,
.muharram-stars {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.eid-stars span,
.muharram-stars span {
  position: absolute;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background:
    rgba(217, 180, 75, 0.72);
  box-shadow:
    0 0 8px rgba(217, 180, 75, 0.34);
  animation:
    festival-twinkle
    calc(2.8s + var(--i) * .13s)
    ease-in-out
    calc(var(--i) * -.17s)
    infinite;
}

.eid-lanterns {
  position: absolute;
  top: 4%;
  left: 50%;
  width: min(520px, 50vw);
  height: 160px;
  transform: translateX(-50%);
  pointer-events: none;
}

.eid-lanterns > span {
  position: absolute;
  top: calc(
    8px +
    (var(--i) * 13px)
  );
  left: calc(
    8% +
    (var(--i) * 21%)
  );
  width: 20px;
  height: 33px;
  border-radius: 46% 46% 40% 40%;
  background:
    linear-gradient(
      180deg,
      #fef3c7,
      #eab308 52%,
      #b45309 100%
    );
  box-shadow:
    0 8px 18px rgba(146,64,14,0.12),
    inset 0 0 7px rgba(255,255,255,0.45);
  animation:
    festival-float
    calc(5.5s + var(--i) * .45s)
    ease-in-out
    calc(var(--i) * -.3s)
    infinite;
}

.eid-lanterns > span::before {
  content: "";
  position: absolute;
  left: 50%;
  top: -10px;
  width: 1px;
  height: 12px;
  transform: translateX(-50%);
  background:
    rgba(120,53,15,0.36);
}

.eid-lanterns i {
  position: absolute;
  left: 50%;
  bottom: -12px;
  width: 24px;
  height: 12px;
  transform: translateX(-50%);
  border-radius: 50%;
  background:
    radial-gradient(
      circle,
      #fff7c2 0 20%,
      #f59e0b 52%,
      transparent 72%
    );
  filter: blur(1px);
}

.eid-lanterns b {
  position: absolute;
  inset: 7px 8px;
  border:
    1px solid rgba(255,255,255,0.42);
  border-radius: 5px;
}

/* ------------------------------------------------------------
   MUHARRAM
   ------------------------------------------------------------ */

.festival-greeting-muharram { color: #334155; }

.muharram-crescent {
  position: absolute;
  top: 8%;
  right: 5%;
  width: clamp(56px, 5vw, 78px);
  aspect-ratio: 1;
  border-radius: 50%;
  background:
    linear-gradient(
      145deg,
      #f8fafc,
      #94a3b8 70%,
      #475569 100%
    );
  box-shadow:
    0 12px 30px rgba(30,41,59,0.08);
  animation:
    festival-float
    8s
    ease-in-out
    infinite;
}

.muharram-crescent span {
  position: absolute;
  width: 82%;
  height: 82%;
  top: -8%;
  right: -12%;
  border-radius: 50%;
  background:
    rgba(255,255,255,0.98);
}

.muharram-stars span {
  background:
    rgba(100,116,139,0.7);
  box-shadow:
    0 0 8px rgba(100,116,139,0.26);
}

.muharram-glass {
  position: absolute;
  left: 7%;
  bottom: 8%;
  width: 170px;
  height: 58px;
  display: flex;
  align-items: flex-end;
  gap: 10px;
  opacity: 0.42;
  pointer-events: none;
}

.muharram-glass span {
  display: block;
  width: 20px;
  height: 42px;
  border-radius:
    2px 2px 8px 8px;
  border:
    1px solid rgba(100,116,139,0.28);
  background:
    linear-gradient(
      180deg,
      rgba(226,232,240,0.55),
      rgba(100,116,139,0.2)
    );
  transform-origin: bottom;
  animation:
    festival-float
    calc(5.8s + var(--i, 0) * .4s)
    ease-in-out
    infinite;
}

.muharram-glass span:nth-child(2) {
  height: 52px;
}

.muharram-glass span:nth-child(3) {
  height: 36px;
}

`;