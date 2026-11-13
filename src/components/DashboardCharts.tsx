import { useEffect, useRef } from "react";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { inr, inrShort, kg } from "@/lib/format";

function ChartScroller({ children, ready }: { children: React.ReactNode; ready?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollLeft = el.scrollWidth;
  }, [ready]);
  return (
    <div ref={ref} className="h-full w-full overflow-x-auto">
      <div className="h-full min-w-[720px]">{children}</div>
    </div>
  );
}

export default function DashboardCharts({
  isLoading, revenueData, kgData,
}: {
  isLoading: boolean;
  revenueData: Array<{ month: string; revenue: number; received: number }>;
  kgData: Array<{ month: string; value: number }>;
}) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <Card className="routes-glass-panel">
        <CardHeader>
          <CardTitle className="text-base">Revenue vs Payment Received — Last 12 Months</CardTitle>
          <p className="text-xs text-muted-foreground mt-1">Opens on the current month — scroll left for previous months.</p>
        </CardHeader>
        <CardContent className="h-80">
          <ChartScroller ready={!isLoading}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={revenueData} barGap={2} barCategoryGap="18%">
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                <XAxis dataKey="month" stroke="var(--foreground)" fontSize={13} fontWeight={600} tickLine={false} axisLine={false} />
                <YAxis stroke="var(--foreground)" fontSize={13} fontWeight={600} tickLine={false} axisLine={false} tickFormatter={(v) => inrShort(v)} />
                <Tooltip formatter={(v: number) => inr(v)} contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--foreground)", fontWeight: 600 }} labelStyle={{ color: "var(--foreground)" }} />
                <Legend wrapperStyle={{ fontSize: 13, fontWeight: 600 }} />
                <Bar dataKey="revenue" name="Total Revenue" fill="var(--brand)" radius={[6, 6, 0, 0]} />
                <Bar dataKey="received" name="Total Payment Received" fill="var(--accent-sky)" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartScroller>
        </CardContent>
      </Card>

      <Card className="routes-glass-panel">
        <CardHeader>
          <CardTitle className="text-base">Collections by Month (KG) — Last 12 Months</CardTitle>
          <p className="text-xs text-muted-foreground mt-1">Opens on the current month — scroll left for previous months.</p>
        </CardHeader>
        <CardContent className="h-80">
          <ChartScroller ready={!isLoading}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={kgData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                <XAxis dataKey="month" stroke="var(--foreground)" fontSize={13} fontWeight={600} tickLine={false} axisLine={false} />
                <YAxis stroke="var(--foreground)" fontSize={13} fontWeight={600} tickLine={false} axisLine={false} tickFormatter={(v) => String(Math.round(v))} />
                <Tooltip formatter={(v: number) => kg(v)} contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--foreground)", fontWeight: 600 }} labelStyle={{ color: "var(--foreground)" }} />
                <Bar dataKey="value" fill="var(--accent-sky)" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartScroller>
        </CardContent>
      </Card>
    </div>
  );
}
