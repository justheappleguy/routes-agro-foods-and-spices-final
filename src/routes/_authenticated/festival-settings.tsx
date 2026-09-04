import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CalendarDays, RefreshCw, Save, Sparkles } from "lucide-react";

import { useAuth } from "@/lib/auth-context";
import { useFestival } from "@/lib/festival-context";
import { addDaysIso, resolveFestivalDate, todayIso } from "@/lib/festival/calendar";
import {
  saveFestivalDate,
  syncFestivalCalendar,
} from "@/lib/festival/festival.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const FESTIVAL_ADMIN_EMAIL = "preejithmohan98@gmail.com";

export const Route = createFileRoute("/_authenticated/festival-settings")({
  component: FestivalSettingsPage,
  head: () => ({
    meta: [
      { title: "Settings | Routes Operations" },
      {
        name: "description",
        content:
          "Application settings including festival dates, greetings and celebration effects for Routes Agro Foods & Spices operations.",
      },
      { property: "og:title", content: "Settings | Routes Operations" },
      {
        property: "og:description",
        content:
          "Application settings including festival dates, greetings and celebration effects.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

function FestivalSettingsPage() {
  const { user } = useAuth();
  const {
    settings,
    calendar,
    active,
    today,
    realToday,
    dateOverride,
    setDateOverride,
    refresh,
  } = useFestival();

  const [year, setYear] = useState(() => new Date().getFullYear());
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [starts, setStarts] = useState<Record<string, string>>({});
  const [ends, setEnds] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const isAdmin =
    (user?.email ?? "").toLowerCase() === FESTIVAL_ADMIN_EMAIL;

  useEffect(() => {
    const next: Record<string, string> = {};
    const nextStart: Record<string, string> = {};
    const nextEnd: Record<string, string> = {};
    for (const setting of settings) {
      const date = resolveFestivalDate(setting, calendar, year) ?? "";
      next[setting.festival_key] = date;
      nextStart[setting.festival_key] =
        setting.start_date_override?.slice(0, 10) ??
        (date ? addDaysIso(date, -Math.abs(setting.start_offset_days ?? 0)) : "");
      nextEnd[setting.festival_key] =
        setting.end_date_override?.slice(0, 10) ??
        (date ? addDaysIso(date, Math.abs(setting.end_offset_days ?? 0)) : "");
    }
    setDrafts(next);
    setStarts(nextStart);
    setEnds(nextEnd);
  }, [settings, calendar, year]);

  const ordered = useMemo(
    () =>
      [...settings].sort(
        (a, b) =>
          (drafts[a.festival_key] || "9999").localeCompare(
            drafts[b.festival_key] || "9999",
          ) || a.festival_name.localeCompare(b.festival_name),
      ),
    [settings, drafts],
  );

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-lg p-6">
        <div className="rounded-2xl border border-white/20 bg-background/50 p-6 text-center backdrop-blur-xl">
          <h1 className="text-lg font-semibold">Settings</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            You have no privilege to access this page. Please contact the
            system administrator.
          </p>
        </div>
      </div>
    );
  }

  const handleSave = async (key: string, name: string) => {
    const value = drafts[key];
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      toast.error("Pick a valid date first");
      return;
    }
    setSaving(key);
    try {
      await saveFestivalDate({
        data: {
          festivalKey: key,
          festivalName: name,
          year,
          festivalDate: value,
          startDate: starts[key] || null,
          endDate: ends[key] || null,
        },
      });
      await refresh();
      toast.success(`${name} saved`);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not save the date",
      );
    } finally {
      setSaving(null);
    }
  };


  const handleSync = async () => {
    setSyncing(true);
    try {
      const result = await syncFestivalCalendar({
        data: { year, force: true },
      });
      await refresh();
      toast.success(
        result.sourceOk
          ? `Synced ${result.synced} dates for ${year}`
          : `Online source unavailable — ${result.synced} fixed dates applied`,
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Sync failed",
      );
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <header className="rounded-2xl border border-white/20 bg-background/50 p-5 backdrop-blur-xl">
        <h1 className="flex items-center gap-2 text-xl font-semibold">
          <Sparkles className="size-5 text-primary" />
          Settings
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Festival celebrations — dates sync automatically each year. Any date
          you set here is kept as a manual override and never gets overwritten.
        </p>
      </header>

      {/* Test date */}
      <section className="rounded-2xl border border-white/20 bg-background/50 p-5 backdrop-blur-xl">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <CalendarDays className="size-4 text-primary" />
          Preview date (for testing)
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Pretend today is another date to see how celebrations appear. This only
          affects celebration effects on your device for this session.
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Input
            type="date"
            className="w-auto"
            value={dateOverride ?? realToday}
            onChange={(event) =>
              setDateOverride(event.target.value || null)
            }
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => setDateOverride(todayIso())}
          >
            Today
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setDateOverride(null)}
            disabled={!dateOverride}
          >
            Clear override
          </Button>
        </div>

        <p className="mt-3 text-xs text-muted-foreground">
          Showing celebrations for <strong>{today}</strong>
          {dateOverride ? " (override active)" : ""} —{" "}
          {active.length > 0
            ? active.map((item) => item.name).join(", ")
            : "no active celebration"}
        </p>
      </section>

      {/* Year + sync */}
      <section className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/20 bg-background/50 p-5 backdrop-blur-xl">
        <label className="text-sm font-medium">Calendar year</label>
        <Input
          type="number"
          className="w-28"
          value={year}
          onChange={(event) =>
            setYear(Number(event.target.value) || new Date().getFullYear())
          }
        />
        <Button size="sm" onClick={handleSync} disabled={syncing}>
          <RefreshCw
            className={`mr-1.5 size-4 ${syncing ? "animate-spin" : ""}`}
          />
          Sync {year}
        </Button>
      </section>

      {/* Festival dates */}
      <section className="overflow-hidden rounded-2xl border border-white/20 bg-background/50 backdrop-blur-xl">
        <ul className="divide-y divide-white/10">
          {ordered.map((setting) => {
            const key = setting.festival_key;
            const row = calendar.find(
              (item) => item.festival_key === key && item.year === year,
            );
            return (
              <li
                key={key}
                className="flex flex-wrap items-center gap-3 px-4 py-3"
              >
                <div className="min-w-[10rem] flex-1">
                  <div className="text-sm font-medium">
                    {setting.festival_name}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {setting.greeting} · {setting.effect_type} ·{" "}
                    {row?.is_manual_override
                      ? "manual"
                      : (row?.source ?? "not set")}
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-3">
                  <label className="text-xs text-muted-foreground">
                    <span className="mb-1 block">Festival date</span>
                    <Input
                      type="date"
                      className="w-auto"
                      value={drafts[key] ?? ""}
                      onChange={(event) =>
                        setDrafts((current) => ({
                          ...current,
                          [key]: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className="text-xs text-muted-foreground">
                    <span className="mb-1 block">Show from</span>
                    <Input
                      type="date"
                      className="w-auto"
                      value={starts[key] ?? ""}
                      onChange={(event) =>
                        setStarts((current) => ({
                          ...current,
                          [key]: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className="text-xs text-muted-foreground">
                    <span className="mb-1 block">Show until</span>
                    <Input
                      type="date"
                      className="w-auto"
                      value={ends[key] ?? ""}
                      onChange={(event) =>
                        setEnds((current) => ({
                          ...current,
                          [key]: event.target.value,
                        }))
                      }
                    />
                  </label>
                </div>


                <Button
                  size="sm"
                  variant="outline"
                  disabled={saving === key}
                  onClick={() => handleSave(key, setting.festival_name)}
                >
                  <Save className="mr-1.5 size-4" />
                  Save
                </Button>
              </li>
            );
          })}
          {ordered.length === 0 && (
            <li className="px-4 py-6 text-center text-sm text-muted-foreground">
              No festival configuration found yet.
            </li>
          )}
        </ul>
      </section>
    </div>
  );
}
