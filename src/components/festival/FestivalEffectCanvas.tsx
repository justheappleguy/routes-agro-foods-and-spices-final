import { useEffect, useRef } from "react";
import type { FestivalEffectType, FestivalIntensity } from "@/lib/festival/types";

type Props = {
  effect: FestivalEffectType;
  intensity: FestivalIntensity;
  side: "left" | "right";
};

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vrot: number;
  life: number;
  maxLife: number;
  hue: number;
  depth: number;
  sway: number;
  swaySpeed: number;
  flip: number;
  flipSpeed: number;
};

type Rocket = {
  x: number;
  y: number;
  vy: number;
  targetY: number;
  hue: number;
  exploded: boolean;
};

const COUNTS: Record<FestivalIntensity, number> = {
  low: 26,
  medium: 44,
  high: 70,
};

/**
 * A single <canvas> renders the whole celebration — no per-particle DOM nodes,
 * no React re-renders, and the loop stops while the tab is hidden.
 */
export function FestivalEffectCanvas({ effect, intensity, side }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (effect === "none" || effect === "flag") return;

    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (reduceMotion) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let width = 0;
    let height = 0;

    const resize = () => {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener("resize", resize);

    const max = COUNTS[intensity] ?? COUNTS.medium;
    const particles: Particle[] = [];
    const rockets: Rocket[] = [];
    const originX = () => (side === "right" ? width * 0.78 : width * 0.22);

    const hueFor = () => {
      switch (effect) {
        case "flowers":
          return 330 + Math.random() * 40; // pinks / magentas with warm accents
        case "snow":
          return 205;
        case "confetti":
          return Math.random() * 360;
        case "fireworks":
          return Math.random() * 360;
        case "lights":
          return 38 + Math.random() * 18; // warm lamp glow
        default:
          return 130 + Math.random() * 40;
      }
    };

    const spawn = (fromTop = true): Particle => {
      const depth = 0.45 + Math.random() * 0.55;
      const biasedX =
        Math.random() < 0.55
          ? originX() + (Math.random() - 0.5) * width * 0.6
          : Math.random() * width;
      return {
        x: Math.max(-20, Math.min(width + 20, biasedX)),
        y: fromTop ? -20 - Math.random() * 120 : Math.random() * height,
        vx: (side === "right" ? -0.12 : 0.12) + (Math.random() - 0.5) * 0.3,
        vy: (effect === "snow" ? 0.35 : 0.75) * depth + Math.random() * 0.5,
        size: (effect === "snow" ? 2.4 : 7) * depth + Math.random() * 2.4,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.045,
        life: 0,
        maxLife: 4000,
        hue: hueFor(),
        depth,
        sway: 0.5 + Math.random() * 1.6,
        swaySpeed: 0.008 + Math.random() * 0.02,
        flip: Math.random() * Math.PI * 2,
        flipSpeed: 0.02 + Math.random() * 0.05,
      };
    };

    const spawnBurst = (x: number, y: number, hue: number) => {
      const count = 22;
      for (let i = 0; i < count; i += 1) {
        const angle = (Math.PI * 2 * i) / count;
        const speed = 0.9 + Math.random() * 1.1;
        particles.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size: 1.6 + Math.random(),
          rot: 0,
          vrot: 0,
          life: 0,
          maxLife: 70 + Math.random() * 40,
          hue,
          depth: 1,
          sway: 0,
          swaySpeed: 0,
          flip: 0,
          flipSpeed: 0,
        });
      }
    };

    const drawPetal = (p: Particle, alpha: number) => {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.scale(1, Math.max(0.25, Math.abs(Math.cos(p.flip))));
      ctx.globalAlpha = alpha;
      const gradient = ctx.createLinearGradient(-p.size, 0, p.size, 0);
      gradient.addColorStop(0, `hsla(${p.hue}, 78%, 78%, 1)`);
      gradient.addColorStop(1, `hsla(${p.hue - 25}, 85%, 58%, 1)`);
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size, p.size * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = `hsla(${p.hue - 35}, 70%, 45%, 0.35)`;
      ctx.lineWidth = 0.6;
      ctx.stroke();
      ctx.restore();
    };

    const drawSnow = (p: Particle, alpha: number) => {
      ctx.save();
      ctx.globalAlpha = alpha * (0.35 + p.depth * 0.65);
      ctx.filter = p.depth < 0.65 ? "blur(1.6px)" : "none";
      ctx.fillStyle = "rgba(255,255,255,0.95)";
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    const drawConfetti = (p: Particle, alpha: number) => {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      const squash = Math.max(0.12, Math.abs(Math.cos(p.flip)));
      ctx.globalAlpha = alpha;
      ctx.fillStyle = `hsla(${p.hue}, 85%, ${48 + squash * 22}%, 1)`;
      ctx.fillRect(-p.size / 2, (-p.size / 4) * squash, p.size, (p.size / 2) * squash);
      ctx.restore();
    };

    const drawGlow = (p: Particle, alpha: number) => {
      ctx.save();
      ctx.globalAlpha = alpha * 0.85;
      const gradient = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size * 3);
      gradient.addColorStop(0, `hsla(${p.hue}, 95%, 72%, 0.9)`);
      gradient.addColorStop(1, `hsla(${p.hue}, 95%, 60%, 0)`);
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    let frame = 0;
    let raf = 0;
    let running = true;

    const tick = () => {
      if (!running) return;
      frame += 1;
      ctx.clearRect(0, 0, width, height);

      if (effect === "fireworks") {
        if (frame % 90 === 0 && rockets.length < 2) {
          rockets.push({
            x: originX() + (Math.random() - 0.5) * width * 0.3,
            y: height,
            vy: -(2.2 + Math.random()),
            targetY: height * (0.18 + Math.random() * 0.2),
            hue: Math.random() * 360,
            exploded: false,
          });
        }

        for (let i = rockets.length - 1; i >= 0; i -= 1) {
          const rocket = rockets[i]!;
          rocket.y += rocket.vy;
          ctx.save();
          ctx.globalAlpha = 0.85;
          ctx.fillStyle = `hsla(${rocket.hue}, 90%, 70%, 1)`;
          ctx.beginPath();
          ctx.arc(rocket.x, rocket.y, 1.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();

          if (rocket.y <= rocket.targetY) {
            spawnBurst(rocket.x, rocket.y, rocket.hue);
            rockets.splice(i, 1);
          }
        }

        for (let i = particles.length - 1; i >= 0; i -= 1) {
          const p = particles[i]!;
          p.x += p.vx;
          p.y += p.vy;
          p.vy += 0.016;
          p.vx *= 0.985;
          p.life += 1;
          const alpha = Math.max(0, 1 - p.life / p.maxLife);
          if (alpha <= 0.02) {
            particles.splice(i, 1);
            continue;
          }
          drawGlow(p, alpha);
        }
      } else {
        while (particles.length < max) particles.push(spawn(frame > 4));

        for (let i = particles.length - 1; i >= 0; i -= 1) {
          const p = particles[i]!;
          p.life += 1;
          // gentle air drag + wind sway makes the fall feel real
          p.vy += 0.006 * p.depth;
          const terminal = (effect === "snow" ? 1.1 : 2.4) * p.depth + 0.4;
          if (p.vy > terminal) p.vy = terminal;
          p.x += p.vx + Math.sin(p.life * p.swaySpeed) * p.sway * p.depth;
          p.y += p.vy;
          p.rot += p.vrot + Math.sin(p.life * p.swaySpeed) * 0.006;
          p.flip += p.flipSpeed;

          const fadeIn = Math.min(1, p.life / 30);
          const alpha = fadeIn * (0.45 + p.depth * 0.5);

          if (p.y > height + 40 || p.x < -60 || p.x > width + 60) {
            particles.splice(i, 1, spawn(true));
            continue;
          }

          if (effect === "snow") drawSnow(p, alpha);
          else if (effect === "flowers") drawPetal(p, alpha);
          else if (effect === "confetti") drawConfetti(p, alpha);
          else drawGlow(p, alpha);
        }
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);

    const onVisibility = () => {
      if (document.hidden) {
        running = false;
        cancelAnimationFrame(raf);
      } else if (!running) {
        running = true;
        raf = requestAnimationFrame(tick);
      }
    };

    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibility);
      particles.length = 0;
      rockets.length = 0;
    };
  }, [effect, intensity, side]);

  if (effect === "none" || effect === "flag") return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="pointer-events-none fixed inset-0 h-screen w-screen select-none"
      style={{ zIndex: 20 } as React.CSSProperties}
    />
  );
}
