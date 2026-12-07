import logo from "@/assets/routes-logo.webp";
import { cn } from "@/lib/utils";

interface LogoProps {
  className?: string;
  size?: number;
}

export function RoutesLogo({
  className,
  size = 44,
}: LogoProps) {
  return (
    <img
      src={logo}
      alt="Routes Agro Foods & Spices"
      width={size}
      height={size}
      className={cn("object-contain select-none", className)}
      draggable={false}
    />
  );
}

export const routesLogoUrl = logo;