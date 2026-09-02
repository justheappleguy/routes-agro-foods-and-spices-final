export type FestivalEffectType =
  | "flowers"
  | "snow"
  | "fireworks"
  | "flag"
  | "confetti"
  | "particles"
  | "lights"
  | "none";

export type FestivalIntensity = "low" | "medium" | "high";
export type FestivalSide = "left" | "right" | "auto";

export type FestivalSetting = {
  id: string;
  festival_key: string;
  festival_name: string;
  category: string;
  greeting: string;
  effect_type: FestivalEffectType;
  intensity: FestivalIntensity;
  start_offset_days: number;
  end_offset_days: number;
  start_date_override: string | null;
  end_date_override: string | null;
  priority: number;
  preferred_side: FestivalSide;
  is_enabled: boolean;
  fixed_month: number | null;
  fixed_day: number | null;
  match_aliases: string[] | null;
};

export type FestivalCalendarRow = {
  id: string;
  festival_key: string;
  festival_name: string;
  year: number;
  festival_date: string;
  source: string;
  is_manual_override: boolean;
  last_synced_at: string | null;
};

export type ActiveFestival = {
  key: string;
  name: string;
  greeting: string;
  effect: FestivalEffectType;
  intensity: FestivalIntensity;
  priority: number;
  side: "left" | "right";
  date: string;
  startDate: string;
  endDate: string;
};
