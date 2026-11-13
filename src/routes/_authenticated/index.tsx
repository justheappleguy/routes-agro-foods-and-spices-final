import { createFileRoute, Link } from "@tanstack/react-router";

import { useEffect, useMemo, useRef, useState } from "react";

import { useQuery } from "@tanstack/react-query";

import { getDashboardSnapshot } from "@/lib/operations.functions";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

import { Input } from "@/components/ui/input";

import { Label } from "@/components/ui/label";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { inr, inrShort, kg, fmtDate, todayIso } from "@/lib/format";

import {

   BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend,

} from "recharts";

import { Users, ShoppingCart, IndianRupee, Sprout, CheckCircle2, CircleDashed, TrendingUp, Package, CalendarDays, Warehouse, Boxes, Droplets, Scissors, Wallet, ArrowRight } from "lucide-react";

import { paymentStatusTone, paymentStatusLabel } from "@/lib/payment-status";

import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";

/** Horizontal chart scroller that lands on the most recent (current) month by default. */

function ChartScroller({ children, ready }: { children: React.ReactNode; ready?: boolean }) {

   const ref = useRef<HTMLDivElement>(null);

   useEffect(() => {

     const el = ref.current;

     if (!el) return;

     // Land on the right edge = current month, while previous months stay scrollable to the left.

     el.scrollLeft = el.scrollWidth;

   }, [ready]);

   return (

     <div ref={ref} className="h-full w-full overflow-x-auto">

       <div className="h-full min-w-[720px]">{children}</div>

     </div>

   );

}

export const Route = createFileRoute("/_authenticated/")({

   component: Dashboard,

});

const isoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

type Preset = "today" | "yesterday" | "7d" | "30d" | "this_month" | "prev_month" | "custom";

function computeRange(preset: Preset, customFrom: string, customTo: string): { from: string; to: string; label: string } {

   const today = new Date();

   const iso = isoDate;

   const startOfMonth = (y: number, m: number) => new Date(y, m, 1);

   const endOfMonth = (y: number, m: number) => new Date(y, m + 1, 0);

   const y = today.getFullYear(), m = today.getMonth();

   switch (preset) {

     case "today": return { from: iso(today), to: iso(today), label: "Today (Process Completed)" };

     case "yesterday": {

       const d = new Date(today); d.setDate(d.getDate() - 1);

       return { from: iso(d), to: iso(d), label: "Yesterday" };

     }

     case "7d": {

       const d = new Date(today); d.setDate(d.getDate() - 6);

       return { from: iso(d), to: iso(today), label: "Last 7 Days" };

     }

     case "30d": {

       const d = new Date(today); d.setDate(d.getDate() - 29);

       return { from: iso(d), to: iso(today), label: "Last 30 Days" };

     }

     case "this_month":

       return { from: iso(startOfMonth(y, m)), to: iso(today), label: "This Month" };

     case "prev_month":

       return { from: iso(startOfMonth(y, m - 1)), to: iso(endOfMonth(y, m - 1)), label: "Previous Month" };

     case "custom":

       return { from: customFrom || iso(today), to: customTo || iso(today), label: "Custom Range" };

   }

}

function Dashboard() {

   const [preset, setPreset] = useState<Preset>("7d");

   const [customFrom, setCustomFrom] = useState("");

   const [customTo, setCustomTo] = useState("");

   const range = useMemo(() => computeRange(preset, customFrom, customTo), [preset, customFrom, customTo]);

   useRealtimeInvalidate(

     ["purchases", "sorting", "warehousing", "payments", "farmers", "warehouse_lots", "warehouse_lot_dispatches", "sack_returns", "sack_payments"],

     [["dashboard"], ["purchases"], ["sorting"], ["warehousing"], ["payments"], ["farmers"], ["warehouse_lots"], ["godown-approvals"]],

     { pollMs: 60 * 60 * 1000 },

   );

   const { data, isLoading } = useQuery({
     queryKey:["dashboard",range.from,range.to],
     queryFn:async()=>{
       const today=new Date();
       const todayStr=todayIso();
       const monthStart=isoDate(new Date(today.getFullYear(),today.getMonth(),1));
       const twelveMonthsAgo=isoDate(new Date(today.getFullYear(),today.getMonth()-11,1));
       const snapshot=await getDashboardSnapshot({
         data:{from:range.from,to:range.to,today:todayStr,monthStart,twelveMonthsAgo}
       });
       const monthRows=new Map<string,any>(
         (snapshot.monthlyChart??[]).map((row:any)=>[row.month_key,row])
       );
       const orderedMonths:string[]=[];
       const monthlyChart:any[]=[];
       const monthlyChartKg:any[]=[];
       for(let i=11;i>=0;i--){
         const d=new Date(today.getFullYear(),today.getMonth()-i,1);
         const key=\`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}\`;
         const label=d.toLocaleDateString("en-IN",{month:"short",year:"2-digit"});
         const row=monthRows.get(key)??{};
         orderedMonths.push(key);
         monthlyChart.push({month:label,revenue:Number(row.revenue??0),received:Number(row.received??0)});
         monthlyChartKg.push({month:label,value:Number(row.kg??0)});
       }
       const recent:any[]=[
         ...(snapshot.recentP??[]).map((r:any)=>({
           id:r.id,source:"collection",title:r.farmer?.name??"—",
           sub:\`${fmtDate(r.purchase_date)} · Collection\`,
           amount:Number(r.gross_amount??0),status:r.payment_status??"pending",
           date:r.purchase_date,to:"/history"
         })),
         ...(snapshot.recentS??[]).map((r:any)=>{
           const isGrading=/^\[GRADING\]/i.test(r.notes??"");
           return {
             id:r.id,source:isGrading?"grading":"sorting",title:r.customer_name??"—",
             sub:\`${fmtDate(r.sort_date)} · ${isGrading?"Grading":"Sorting"}\`,
             amount:Number(r.amount??0),status:r.payment_status??"pending",
             date:r.sort_date,to:"/sorting-history"
           };
         }),
         ...(snapshot.recentW??[]).map((r:any)=>({
           id:r.id,source:"warehouse",title:r.farmer_name??"—",
           sub:\`${fmtDate(r.entry_date)} · Warehousing\`,
           amount:Number(r.total_amount??r.warehouse_charge??0),
           status:r.payment_status??"pending",date:r.entry_date,to:"/warehouse-history"
         }))
       ];
       recent.sort((a,b)=>new Date(b.date).getTime()-new Date(a.date).getTime());
       return {
         todayCount:Number(snapshot.today.count??0),
         todayFarmers:Number(snapshot.today.farmers??0),
         todayValue:Number(snapshot.today.value??0),
         monthlyValue:Number(snapshot.monthly.value??0),
         totalFarmers:Number(snapshot.farmers.count??0),
         totalWeight:Number(snapshot.monthly.weight??0),
         monthlyChart,monthlyChartKg,
         whStock:Number(snapshot.warehouse.stock??0),
         whCharges:Number(snapshot.warehouse.charges??0),
         whActive:Number(snapshot.warehouse.active??0),
         whAvgDays:Number(snapshot.warehouse.avg_days??0),
         lifetimeKg:Number(snapshot.lifetime.kg??0),
         lifetimeAmount:Number(snapshot.lifetime.amount??0),
         lifetimeFarmers:Number(snapshot.lifetime.farmers??0),
         lifetimeCount:Number(snapshot.lifetime.count??0),
         stockKg:Number(snapshot.stock.kg??0),
         stockFarmers:Number(snapshot.stock.farmers??0),
         stockCount:Number(snapshot.stock.count??0),
         recent:recent.slice(0,8),
         analytics:snapshot.analytics,
         godown:snapshot.godown
       };
     },
     staleTime:30_000,

   });

   const analytics = data?.analytics;
   const aLoading = isLoading;
   const godown = data?.godown;

   const TINTS = ["stat-tint-brand", "stat-tint-sky", "stat-tint-violet", "stat-tint-amber", "stat-tint-rose"];

   const ICON_TONES = ["text-brand", "text-accent-sky", "text-accent-violet", "text-accent-amber", "text-accent-rose"];

   const KPI = ({ label, value, sub, icon: Icon, accent, to }: any) => {

     const i = String(label).length % TINTS.length;

     const inner = (

       <Card className={`hover:shadow-md hover:-translate-y-0.5 transition-all cursor-pointer h-full ${TINTS[i]} routes-glass-kpi`}>

         <CardContent className="p-5">

           <div className="flex items-start justify-between">

             <div>

               <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</div>

               <div className={`text-2xl font-semibold tabular-nums mt-2 ${accent ?? ""}`}>{value}</div>

               {sub && <div className="text-xs text-muted-foreground mt-1">{sub}</div>}

             </div>

             <div className={`size-9 rounded-2xl bg-card grid place-items-center ${ICON_TONES[i]}`}>

               <Icon className="size-4" />

             </div>

           </div>

         </CardContent>

       </Card>

     );

     return to ? <Link to={to} className="block">{inner}</Link> : inner;

   };

   const sourceBadge = (source: string) => {

     const map: Record<string, string> = {

       collection: "bg-brand/10 text-brand ring-brand/20",

       sorting: "bg-blue-500/10 text-blue-600 dark:text-blue-400 ring-blue-500/20",

       grading: "bg-violet-500/10 text-violet-600 dark:text-violet-400 ring-violet-500/20",

       warehouse: "bg-amber-500/10 text-amber-600 dark:text-amber-400 ring-amber-500/20",

     };

     const cls = map[source] ?? "bg-muted text-muted-foreground ring-border";

     const label = source.charAt(0).toUpperCase() + source.slice(1);

     return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ${cls}`}>{label}</span>;

   };

   const greeting = (() => {

     const h = new Date().getHours();

     if (h < 12) return "Good morning";

     if (h < 17) return "Good afternoon";

     return "Good evening";

   })();

   const QUICK_ACTIONS = [

     { to: "/purchase", label: "New Collection", icon: ShoppingCart },

     { to: "/farmers", label: "Add Farmer", icon: Users },

     { to: "/drying", label: "Drying & Polishing", icon: Droplets },

     { to: "/sorting", label: "Sorting & Grading", icon: Scissors },

     { to: "/warehousing", label: "Warehouse", icon: Warehouse },

     { to: "/payments", label: "Payments", icon: Wallet },

   ];

   const MODULES = [

     { to: "/farmers", label: "Farmer Management", desc: "Profiles, defaults and balances", icon: Users },

     { to: "/purchase", label: "Collection Entry", desc: "Record raw cardamom collections", icon: ShoppingCart },

     { to: "/drying", label: "Drying & Polishing", desc: "Track dry yield and bags", icon: Droplets },

     { to: "/sorting", label: "Sorting & Grading", desc: "Grade-wise processing jobs", icon: Scissors },

     { to: "/warehousing", label: "Warehouse Management", desc: "Storage, stock and dispatch", icon: Warehouse },

     { to: "/payments", label: "Payments", desc: "Receivables and settlements", icon: Wallet },

   ];

   return (

     <div className="max-w-7xl mx-auto space-y-6 md:space-y-8 routes-liquid-dashboard">

       <section className="relative overflow-hidden rounded-3xl border border-border bg-card p-6 md:p-8 routes-glass-hero">

         <div

           aria-hidden

           className="pointer-events-none absolute -right-16 -top-24 size-72 rounded-full bg-primary/10 blur-2xl"

         />

         <div

           aria-hidden

           className="pointer-events-none absolute right-10 bottom-[-4rem] size-52 rounded-full bg-accent-teal/10 blur-2xl"

         />

         <div className="relative grid gap-6 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">

           <div className="min-w-0">

             <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">{greeting}</div>

             <h1 className="mt-2 text-2xl md:text-3xl font-semibold tracking-tight">Agro-Processing Operations</h1>

             <p className="mt-2 text-sm text-muted-foreground max-w-xl">

               Manage procurement, processing, inventory, warehouse and payments from one unified workspace.

             </p>

           </div>

           <div className="hidden md:grid size-28 place-items-center rounded-3xl bg-primary/10 text-primary shrink-0">

             <Sprout className="size-12" />

           </div>

         </div>

         <div className="relative mt-6 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">

           {QUICK_ACTIONS.map((a) => (

             <Link

               key={a.label}

               to={a.to}

               className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-background px-3 py-2.5 text-xs font-medium hover:border-primary/40 hover:bg-primary/5 transition-colors routes-glass-action"

             >

               <a.icon className="size-4 text-primary shrink-0" />

               <span className="truncate">{a.label}</span>

             </Link>

           ))}

         </div>

       </section>

       {!!godown?.waiting && (

         <Link to="/warehousing" className="block">

           <Card className="border-amber-500/50 bg-amber-500/10 hover:shadow-md hover:-translate-y-0.5 transition-all routes-glass-approval">

             <CardContent className="p-4 flex items-center justify-between gap-3">

               <div className="flex items-center gap-3">

                 <span className="grid size-9 place-items-center rounded-2xl bg-card text-amber-600">

                   <Warehouse className="size-4" />

                 </span>

                 <div>

                   <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Waiting for Approval</div>

                   <div className="text-lg font-semibold tabular-nums">

                     {godown.waiting} godown {godown.waiting === 1 ? "entry" : "entries"} · {kg(godown.waitingKg)}

                   </div>

                 </div>

               </div>

               <span className="text-xs font-medium text-amber-700 dark:text-amber-300">Open Warehousing →</span>

             </CardContent>

           </Card>

         </Link>

       )}

       <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 routes-dashboard-kpi-grid">

         <KPI label="Today's Proc Completed" value={isLoading ? "—" : data?.todayCount ?? 0} icon={ShoppingCart} to="/history" />

         <KPI label="Today's Farmers" value={isLoading ? "—" : data?.todayFarmers ?? 0} icon={Users} to="/farmers" />

         <KPI label="Today's Value" value={isLoading ? "—" : inrShort(data?.todayValue ?? 0)} icon={IndianRupee} accent="text-brand" to="/history" />

         <KPI label="Monthly Value" value={isLoading ? "—" : inrShort(data?.monthlyValue ?? 0)} icon={Sprout} to="/history" />

         <KPI label="Total Farmers" value={isLoading ? "—" : data?.totalFarmers ?? 0} icon={Users} to="/farmers" />

       </div>

       <Card className="routes-glass-panel">

         <CardHeader>

           <CardTitle className="text-base flex items-center gap-2"><Boxes className="size-4" />Godown Stock Summary</CardTitle>

           <p className="text-xs text-muted-foreground mt-1">

             Completed processes waiting for dispatch — click to view details.

           </p>

         </CardHeader>

         <CardContent className="grid grid-cols-2 md:grid-cols-3 gap-4">

           <KPI label="Total Quantity (KG)" value={isLoading ? "—" : kg(data?.stockKg ?? 0)} icon={Package} accent="text-brand" to="/warehouse-stock" />

           <KPI label="Total Farmers" value={isLoading ? "—" : data?.stockFarmers ?? 0} icon={Users} to="/warehouse-stock" />

           <KPI label="Active Records" value={isLoading ? "—" : data?.stockCount ?? 0} icon={Warehouse} to="/warehouse-stock" />

         </CardContent>

       </Card>

       <Card className="routes-glass-panel">

         <CardHeader className="flex flex-row items-end justify-between flex-wrap gap-3">

           <div>

             <CardTitle className="text-base flex items-center gap-2"><TrendingUp className="size-4" />Period Analytics</CardTitle>

             <p className="text-xs text-muted-foreground mt-1">Showing: <span className="font-medium text-foreground">{range.label}</span> ({fmtDate(range.from)} → {fmtDate(range.to)})</p>

           </div>

           <div className="flex flex-wrap items-end gap-2">

             <div className="space-y-1">

               <Label className="text-[11px]">Period</Label>

               <Select value={preset} onValueChange={(v) => setPreset(v as Preset)}>

                 <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>

                 <SelectContent>

                   <SelectItem value="today">Today (Process Completed)</SelectItem>

                   <SelectItem value="yesterday">Yesterday</SelectItem>

                   <SelectItem value="7d">Last 7 Days</SelectItem>

                   <SelectItem value="30d">Last 30 Days</SelectItem>

                   <SelectItem value="this_month">This Month</SelectItem>

                   <SelectItem value="prev_month">Previous Month</SelectItem>

                   <SelectItem value="custom">Custom Range</SelectItem>

                 </SelectContent>

               </Select>

             </div>

             {preset === "custom" && (

               <>

                 <div className="space-y-1">

                   <Label className="text-[11px]">From</Label>

                   <Input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />

                 </div>

                 <div className="space-y-1">

                   <Label className="text-[11px]">To</Label>

                   <Input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />

                 </div>

               </>

             )}

           </div>

         </CardHeader>

         <CardContent className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-3 gap-4">

           <KPI label="Avg Collection Weight (kg)" value={aLoading ? "—" : kg(analytics?.avgWeight ?? 0)} icon={Sprout} accent="text-brand" />

           <KPI label="Avg Drying Ratio" value={aLoading ? "—" : (analytics?.avgRatio ?? 0).toFixed(2)} sub="raw / dry" icon={TrendingUp} />

           <KPI label="Total Revenue" value={aLoading ? "—" : inrShort(analytics?.overallAmount ?? 0)} sub="Collections + Sorting + Grading + Warehouse" icon={ShoppingCart} />

           <KPI label="Total Farmers" value={aLoading ? "—" : analytics?.totalFarmersPeriod ?? 0} sub="unique in period" icon={Users} to="/farmers" />

           <KPI label="Total KG Collected" value={aLoading ? "—" : kg(analytics?.totalQty ?? 0)} icon={Package} />

           <KPI label="Average Farmers" value={aLoading ? "—" : (analytics?.avgFarmers ?? 0).toFixed(2)} sub="per day in period" icon={Users} />

           <KPI label="Total Payment Received" value={aLoading ? "—" : inrShort(analytics?.collectedAmount ?? 0)}

             sub="Collections + Sorting + Grading + Warehouse" icon={CheckCircle2} accent={paymentStatusTone("paid")} to="/payments" />

           <KPI label="Total Pending" value={aLoading ? "—" : inrShort(analytics?.pendingAmount ?? 0)}

             sub="to be received" icon={CircleDashed} accent={paymentStatusTone("pending")} to="/payments" />

           <KPI label="Overall Total" value={aLoading ? "—" : inrShort(analytics?.overallAmount ?? 0)}

             sub="Collection + Sorting + Grading + Warehousing" icon={IndianRupee} to="/payments" />

         </CardContent>

       </Card>

       <Card className="routes-glass-panel">

         <CardHeader>

           <CardTitle className="text-base flex items-center gap-2"><CalendarDays className="size-4" />Lifetime Totals</CardTitle>

           <p className="text-xs text-muted-foreground mt-1">All-time totals — not affected by the period filter above.</p>

         </CardHeader>

         <CardContent className="grid grid-cols-2 md:grid-cols-4 gap-4">

           <KPI label="Lifetime Farmers" value={isLoading ? "—" : data?.lifetimeFarmers ?? 0} icon={Users} />

           <KPI label="Lifetime Collections" value={isLoading ? "—" : data?.lifetimeCount ?? 0} icon={ShoppingCart} />

           <KPI label="Lifetime KG Collected" value={isLoading ? "—" : kg(data?.lifetimeKg ?? 0)} icon={Package} accent="text-brand" />

           <KPI label="Lifetime Value" value={isLoading ? "—" : inrShort(data?.lifetimeAmount ?? 0)} icon={IndianRupee} />

         </CardContent>

       </Card>

       <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

         <Card className="routes-glass-panel">

           <CardHeader>

             <CardTitle className="text-base">Revenue vs Payment Received — Last 12 Months</CardTitle>

             <p className="text-xs text-muted-foreground mt-1">Opens on the current month — scroll left for previous months.</p>

           </CardHeader>

           <CardContent className="h-80">

             <ChartScroller ready={!isLoading}>

                 <ResponsiveContainer width="100%" height="100%">

                   <BarChart data={data?.monthlyChart ?? []} barGap={2} barCategoryGap="18%">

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

                   <BarChart data={data?.monthlyChartKg ?? []}>

                     <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />

                     <XAxis dataKey="month" stroke="var(--foreground)" fontSize={13} fontWeight={600} tickLine={false} axisLine={false} />

                     <YAxis stroke="var(--foreground)" fontSize={13} fontWeight={600} tickLine={false} axisLine={false} tickFormatter={(v) => `${Math.round(v)}`} />

                     <Tooltip formatter={(v: number) => kg(v)} contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--foreground)", fontWeight: 600 }} labelStyle={{ color: "var(--foreground)" }} />

                     <Bar dataKey="value" fill="var(--accent-sky)" radius={[6, 6, 0, 0]} />

                   </BarChart>

                 </ResponsiveContainer>

             </ChartScroller>

           </CardContent>

         </Card>

       </div>

       <Card className="routes-glass-panel">

         <CardHeader>

           <CardTitle className="text-base">Operations Modules</CardTitle>

           <p className="text-xs text-muted-foreground mt-1">Jump straight into a module.</p>

         </CardHeader>

         <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">

           {MODULES.map((m) => (

             <Link

               key={m.to}

               to={m.to}

               className="group flex items-center gap-3 rounded-2xl border border-border bg-card p-4 hover:border-primary/40 hover:shadow-sm transition-all"

             >

               <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">

                 <m.icon className="size-5" />

               </span>

               <span className="min-w-0 flex-1">

                 <span className="block text-sm font-medium truncate">{m.label}</span>

                 <span className="block text-xs text-muted-foreground truncate">{m.desc}</span>

               </span>

               <ArrowRight className="size-4 text-muted-foreground shrink-0 transition-transform group-hover:translate-x-0.5" />

             </Link>

           ))}

         </CardContent>

       </Card>

       <Card className="routes-glass-panel">

         <CardHeader>

           <CardTitle className="text-base flex items-center gap-2"><Warehouse className="size-4" />Recent Activity</CardTitle>

           <p className="text-xs text-muted-foreground mt-1">Latest entries across modules — tap to open.</p>

         </CardHeader>

         <CardContent className="p-0">

           <div className="divide-y divide-border">

             {(data?.recent ?? []).length === 0 && (

               <div className="p-6 text-sm text-muted-foreground text-center">No activity yet.</div>

             )}

             {(data?.recent ?? []).map((r: any) => (

               <Link key={`${r.source}-${r.id}`} to={r.to} className="p-4 flex items-center justify-between gap-4 hover:bg-muted/40 transition-colors">

                 <div className="min-w-0">

                   <div className="flex items-center gap-2">

                     {sourceBadge(r.source)}

                     <div className="font-medium truncate">{r.title}</div>

                   </div>

                   <div className="text-xs text-muted-foreground mt-1">

                     {r.sub} ·{" "}

                     <span className={paymentStatusTone(r.status)}>

                       {paymentStatusLabel(r.status)}

                     </span>

                   </div>

                 </div>

                 <div className="text-right shrink-0">

                   <div className="font-semibold tabular-nums">{inr(r.amount)}</div>

                 </div>

               </Link>

             ))}

           </div>

         </CardContent>

       </Card>

     </div>

   );

}


