import { createServerFn } from "@tanstack/react-start";

async function database(write=false) {
 const [{auth},{appPool},{getRequestHeaders}]=await Promise.all([import("@/lib/auth.server"),import("@/lib/db.server"),import("@tanstack/react-start/server")]);
 const session=await auth.api.getSession({headers:getRequestHeaders()});
 if(!session) throw new Error("Unauthorized");
 const q=await appPool.query("select role::text as role from public.user_roles where user_id=$1",[session.user.id]);
 const roles=q.rows.map((r:any)=>r.role);
 if(!roles.length) throw new Error("Forbidden");
 if(write&&!roles.some((r:string)=>["admin","owner","staff","accountant"].includes(r))) throw new Error("Insufficient permissions");
 return {appPool,userId:session.user.id};
}

export const listWarehouseEntries=createServerFn({method:"GET"}).handler(async()=>{
 const {appPool}=await database();
 const [rows,farmers]=await Promise.all([
  appPool.query("select * from public.warehousing order by entry_date desc,created_at desc limit 200"),
  appPool.query("select id,name,mobile,whatsapp from public.farmers order by name")
 ]);
 return {rows:rows.rows,farmers:farmers.rows};
});
export const saveWarehouseEntry=createServerFn({method:"POST"}).validator((x:{id?:string|null;payload:Record<string,unknown>})=>x).handler(async({data})=>{
 const {appPool,userId}=await database(true); const p=data.payload;
 const cols=["entry_date","reference_no","farmer_name","customer_phone","commodity","grade","net_weight","num_sacks","warehouse_in_date","warehouse_out_date","rate_per_kg_per_day","total_amount","amount_received","payment_status","pending_amount","remarks","status"];
 const keys=cols.filter(k=>Object.prototype.hasOwnProperty.call(p,k)); const vals=keys.map(k=>p[k]);
 if(data.id){const sets=keys.map((k,i)=>k+"=$"+(i+1)).join(",");await appPool.query("update public.warehousing set "+sets+",updated_at=now() where id=$"+(keys.length+1),[...vals,data.id]);}
 else {keys.push("created_by");vals.push(userId);await appPool.query("insert into public.warehousing ("+keys.join(",")+") values ("+keys.map((_,i)=>"$"+(i+1)).join(",")+")",vals);}
 return {ok:true};
});
export const deleteWarehouseEntry=createServerFn({method:"POST"}).validator((x:{id:string})=>x).handler(async({data})=>{
 const {appPool}=await database(true); await appPool.query("delete from public.warehousing where id=$1",[data.id]);return {ok:true};
});
export const listWarehouseStock=createServerFn({method:"GET"}).handler(async()=>{
 const {appPool}=await database();
 const [stock,farmers]=await Promise.all([
  appPool.query(`select p.id,p.order_no,p.receipt_no,p.purchase_date,p.polishing_date,p.drying_date,p.dry_qty_kg,p.dispatched_qty_kg,p.raw_qty_kg,p.dispatch_status,p.collection_status,p.farmer_id,p.farm_name_snapshot,fa.name as farm_name,f.name as farmer_name
   from public.purchases p left join public.farms fa on fa.id=p.farm_id left join public.farmers f on f.id=p.farmer_id
   where p.dry_qty_kg is not null and p.dispatch_status is distinct from 'dispatched'
   order by p.polishing_date desc nulls last`),
  appPool.query("select id,name from public.farmers order by name")
 ]);
 return {stock:stock.rows.filter((r:any)=>Number(r.dry_qty_kg??0)-Number(r.dispatched_qty_kg??0)>0.001),farmers:farmers.rows};
});
export const listSackLedger=createServerFn({method:"GET"}).handler(async()=>{
 const {appPool}=await database();
 const [farmers,purchases,returns,payments]=await Promise.all([
  appPool.query("select id,name from public.farmers order by name"),
  appPool.query("select p.id,p.order_no,p.receipt_no,p.purchase_date,p.drying_date,p.farmer_id,p.total_sacks_used,p.dry_sacks_count,p.own_sacks_count,p.routes_sacks_count,p.farm_name_snapshot,f.name as farmer_name from public.purchases p left join public.farmers f on f.id=p.farmer_id order by p.purchase_date desc"),
  appPool.query("select r.id,r.farmer_id,r.return_date,r.sacks_returned,r.notes,f.name as farmer_name from public.sack_returns r left join public.farmers f on f.id=r.farmer_id order by r.return_date desc"),
  appPool.query("select p.id,p.farmer_id,p.payment_date,p.sacks_paid,p.rate_per_sack,p.amount,p.method,p.notes,f.name as farmer_name from public.sack_payments p left join public.farmers f on f.id=p.farmer_id order by p.payment_date desc")
 ]);
 return {farmers:farmers.rows,purchases:purchases.rows,returns:returns.rows,payments:payments.rows};
});
export const createSackRecord=createServerFn({method:"POST"}).validator((x:{kind:"return"|"payment";payload:Record<string,unknown>})=>x).handler(async({data})=>{
 const {appPool,userId}=await database(true);
 const table=data.kind==="return"?"sack_returns":"sack_payments";
 const allowed=data.kind==="return"?["farmer_id","return_date","sacks_returned","notes"]:["farmer_id","payment_date","sacks_paid","rate_per_sack","amount","method","notes"];
 const keys=allowed.filter(k=>Object.prototype.hasOwnProperty.call(data.payload,k));const vals=keys.map(k=>data.payload[k]);keys.push("created_by");vals.push(userId);
 await appPool.query("insert into public."+table+" ("+keys.join(",")+") values ("+keys.map((_,i)=>"$"+(i+1)).join(",")+")",vals);return {ok:true};
});
export const deleteSackRecord=createServerFn({method:"POST"}).validator((x:{kind:"return"|"payment";id:string})=>x).handler(async({data})=>{
 const {appPool}=await database(true);const table=data.kind==="return"?"sack_returns":"sack_payments";await appPool.query("delete from public."+table+" where id=$1",[data.id]);return {ok:true};
});
export const listDryingRows=createServerFn({method:"GET"}).handler(async()=>{
 const {appPool}=await database();
 const [r,approved]=await Promise.all([appPool.query(`select p.id,p.order_no,p.receipt_no,p.purchase_date,p.raw_qty_kg,p.bags,p.sacks_count,p.dryer_no,p.drying_date,p.drying_time,p.polishing_date,p.polishing_time,p.dry_qty_kg,p.dry_sacks_count,p.total_sacks_used,p.drying_ratio,p.dispatch_status,p.collection_status,p.dispatched_qty_kg,p.dispatch_date,p.updated_at,p.farm_name_snapshot,fa.name as farm_name,f.name as farmer_name,f.mobile as farmer_mobile
 from public.purchases p left join public.farms fa on fa.id=p.farm_id left join public.farmers f on f.id=p.farmer_id order by p.purchase_date desc,p.created_at desc,p.id asc`),
 appPool.query("select purchase_ids from public.warehouse_lots where status='approved'")]);
 return {rows:r.rows,approvedIds:approved.rows.flatMap((x:any)=>x.purchase_ids??[])};
});
export const saveDryingRow=createServerFn({method:"POST"}).validator((x:{id:string;payload:Record<string,unknown>})=>x).handler(async({data})=>{
 const {appPool}=await database(true);
 const allowed=["raw_qty_kg","sacks_count","dryer_no","drying_date","drying_time","polishing_date","polishing_time","dry_qty_kg","dry_sacks_count","total_sacks_used","drying_ratio","collection_status"];
 const keys=allowed.filter(k=>Object.prototype.hasOwnProperty.call(data.payload,k));const vals=keys.map(k=>data.payload[k]);
 const r=await appPool.query("update public.purchases set "+keys.map((k,i)=>k+"=$"+(i+1)).join(",")+",updated_at=now() where id=$"+(keys.length+1)+" returning id",[...vals,data.id]);
 if(!r.rowCount)throw new Error("Collection not found");await appPool.query("select public.sync_warehouse_lots()");return {ok:true};
});

export const listSortingData=createServerFn({method:"GET"}).handler(async()=>{
 const {appPool}=await database();
 const [rows,farmers]=await Promise.all([
  appPool.query("select * from public.sorting order by sort_date desc,updated_at desc limit 50"),
  appPool.query("select id,name,mobile,whatsapp from public.farmers order by name")
 ]);
 return {rows:rows.rows,farmers:farmers.rows};
});
export const nextSortingReceipt=createServerFn({method:"GET"}).validator((x:{kind:"sorting"|"grading";date:string})=>x).handler(async({data})=>{
 const {appPool}=await database();const m=data.date.match(/^(\d{4})-(\d{2})-(\d{2})$/);if(!m)throw new Error("Select a valid date");
 const prefix=(data.kind==="grading"?"G":"S")+m[3]+m[2]+m[1].slice(-2);
 const r=await appPool.query("select receipt_no from public.sorting where receipt_no like $1",[prefix+"%"]);
 let max=0;for(const row of r.rows){const suffix=String(row.receipt_no??"").slice(prefix.length);if(/^\d+$/.test(suffix))max=Math.max(max,Number(suffix));}
 return prefix+String(max+1).padStart(3,"0");
});
export const saveSortingEntry=createServerFn({method:"POST"}).validator((x:{id?:string|null;payload:Record<string,unknown>})=>x).handler(async({data})=>{
 const {appPool,userId}=await database(true);const c=await appPool.connect();
 try{
  await c.query("begin");const p=data.payload;const receipt=String(p.receipt_no??"");if(!receipt)throw new Error("Receipt number is required");
  const duplicate=await c.query("select id from public.sorting where receipt_no=$1",[receipt]);
  if(duplicate.rows.some((r:any)=>String(r.id)!==String(data.id??"")))throw new Error("This Receipt No already exists. Please try saving again.");
  const cols=["receipt_no","sort_date","customer_name","customer_phone","quantity_kg","start_time","end_time","rate_per_kg","amount","sacks_used_and_paid","notes","payment_status","amount_paid","pending_amount","additional_charges","additional_comments"];
  const keys=cols.filter(k=>Object.prototype.hasOwnProperty.call(p,k));const vals=keys.map(k=>p[k]);
  if(data.id){await c.query("update public.sorting set "+keys.map((k,i)=>k+"=$"+(i+1)).join(",")+",updated_at=now() where id=$"+(keys.length+1),[...vals,data.id]);}
  else{keys.push("created_by");vals.push(userId);await c.query("insert into public.sorting ("+keys.join(",")+") values ("+keys.map((_,i)=>"$"+(i+1)).join(",")+")",vals);}
  await c.query("commit");return {ok:true};
 }catch(e){await c.query("rollback");throw e;}finally{c.release();}
});

export const listPurchaseHistory=createServerFn({method:"GET"}).validator((x:{from?:string;to?:string;dispatchFilter:string;transportFilter:string})=>x).handler(async({data})=>{
 const {appPool}=await database();const vals:any[]=[];const where:string[]=[];
 if(data.from){vals.push(data.from);where.push("p.purchase_date >= $"+vals.length);}
 if(data.to){vals.push(data.to);where.push("p.purchase_date <= $"+vals.length);}
 if(data.dispatchFilter==="purchased_by_routes"){vals.push("purchased_by_routes");where.push("p.dispatch_type = $"+vals.length);}
 else if(data.dispatchFilter!=="all"){vals.push(data.dispatchFilter);where.push("p.dispatch_status = $"+vals.length);}
 if(data.transportFilter==="yes")where.push("p.used_transportation = true");
 if(data.transportFilter==="no")where.push("p.used_transportation = false");
 const r=await appPool.query(`select p.*,f.name as farmer_name,f.mobile as farmer_mobile,fa.name as farm_name from public.purchases p left join public.farmers f on f.id=p.farmer_id left join public.farms fa on fa.id=p.farm_id ${where.length?"where "+where.join(" and "):""} order by p.purchase_date desc,p.created_at desc`,vals);
 return {rows:r.rows,total:r.rowCount??r.rows.length};
});
export const listFarmerExportOptions=createServerFn({method:"GET"}).handler(async()=>{
 const {appPool}=await database();const r=await appPool.query("select id,name from public.farmers order by name");return r.rows;
});
export const listFarmerExportFarms=createServerFn({method:"GET"}).validator((x:{farmerId:string})=>x).handler(async({data})=>{
 const {appPool}=await database();const r=await appPool.query("select id,name from public.farms where farmer_id=$1 order by name",[data.farmerId]);return r.rows;
});
export const listFarmerExportRows=createServerFn({method:"GET"}).validator((x:{farmerId:string;farmId:string;from?:string;to?:string;status:string})=>x).handler(async({data})=>{
 const {appPool}=await database();const vals:any[]=[data.farmerId];const w=["p.farmer_id=$1"];
 if(data.farmId!=="all"){vals.push(data.farmId);w.push("p.farm_id=$"+vals.length);}
 if(data.from){vals.push(data.from);w.push("p.purchase_date >= $"+vals.length);}
 if(data.to){vals.push(data.to);w.push("p.purchase_date <= $"+vals.length);}
 if(data.status!=="all"){vals.push(data.status);w.push("p.payment_status=$"+vals.length);}
 const r=await appPool.query("select p.purchase_date,p.raw_qty_kg,p.dry_qty_kg,p.dispatched_qty_kg,p.dispatch_status,p.dispatch_date,p.drying_ratio,p.rate,p.gross_amount,p.additional_charges, p.payment_status,fa.name as farm_name from public.purchases p left join public.farms fa on fa.id=p.farm_id where "+w.join(" and ")+" order by p.purchase_date asc",vals);
 return r.rows;
});
export const dispatchPurchaseOrders=createServerFn({method:"POST"}).validator((x:{ids:string[];date:string;type:string})=>x).handler(async({data})=>{
 const {appPool,userId}=await database(true);if(!data.ids.length)throw new Error("No dispatchable orders selected");
 const c=await appPool.connect();try{await c.query("begin");
 await c.query("update public.purchases set dispatch_status='dispatched',dispatch_type=$1,dispatch_date=$2,dispatched_by=$3,collection_status='dispatched',updated_at=now() where id=any($4::uuid[])",[data.type,data.date,userId,data.ids]);
 await c.query("commit");return data.ids.length;
 }catch(e){await c.query("rollback");throw e;}finally{c.release();}
});

export const listWarehouseLots=createServerFn({method:"GET"}).handler(async()=>{
 const {appPool}=await database();await appPool.query("select public.sync_warehouse_lots()");
 const r=await appPool.query("select * from public.warehouse_lots order by last_collection_date desc");return r.rows;
});
export const getLotCollections=createServerFn({method:"GET"}).validator((x:{ids:string[]})=>x).handler(async({data})=>{
 const {appPool}=await database();if(!data.ids.length)return [];
 const r=await appPool.query("select id,order_no,receipt_no,purchase_date,dry_qty_kg,dispatched_qty_kg,raw_qty_kg,total_sacks_used,drying_date,polishing_date,dispatch_status,collection_status from public.purchases where id=any($1::uuid[]) order by purchase_date asc",[data.ids]);return r.rows;
});
export const dispatchStockLot=createServerFn({method:"POST"}).validator((x:{lotId:string;weight:number;date:string;dispatchType?:string;remarks?:string|null})=>x).handler(async({data})=>{
 const {appPool,userId}=await database(true);const r=await appPool.query("select public.dispatch_from_lot($1,$2,$3,$4,$5,$6) as result",[data.lotId,data.weight,data.date,userId,data.dispatchType??"collected_by_farmer",data.remarks??null]);return r.rows[0]?.result;
});
export const dispatchPurchaseQuantity=createServerFn({method:"POST"}).validator((x:{purchaseId:string;weight:number;date:string;dispatchType?:string})=>x).handler(async({data})=>{
 const {appPool,userId}=await database(true);const r=await appPool.query("select public.dispatch_purchase_qty($1,$2,$3,$4,$5) as result",[data.purchaseId,data.weight,data.date,userId,data.dispatchType??"collected_by_farmer"]);return r.rows[0]?.result;
});
export const releaseLotsForDispatch=createServerFn({method:"POST"}).validator((x:{purchaseIds:string[];date:string})=>x).handler(async({data})=>{
 const {appPool,userId}=await database(true);if(!data.purchaseIds.length)return 0;const c=await appPool.connect();
 try{await c.query("begin");const lots=await c.query("select * from public.warehouse_lots where status in ('hold','waiting_approval','approved') and purchase_ids && $1::uuid[] for update",[data.purchaseIds]);
 for(const lot of lots.rows){
  if(lot.status==="approved"){
   const released=await c.query("select public.release_warehouse_lot($1,$2,$3,$4) as result",[lot.id,data.date,userId,"Released automatically on dispatch"]);
   if(released.rows[0]?.result)continue;
  }
  const days=lot.approval_date?Math.max(0,Math.round((new Date(data.date).getTime()-new Date(lot.approval_date).getTime())/86400000)):0;
  const charge=lot.status==="approved"?Math.round(Number(lot.total_weight??0)*Number(lot.rate_per_kg_per_day??0.1)*days*100)/100:0;
  const received=Number(lot.amount_received??0);
  await c.query("update public.warehouse_lots set status='released',release_date=$1,released_by=$2,storage_days_final=$3,final_charge=$4,pending_amount=$5,payment_status=$6,remarks=coalesce(remarks,'Released automatically on dispatch') where id=$7",[data.date,userId,days,charge,Math.max(0,charge-received),charge>0&&received>=charge?"paid":received>0?"partial":"pending",lot.id]);
 }
 await c.query("commit");return lots.rowCount??0;
 }catch(e){await c.query("rollback");throw e;}finally{c.release();}
});

export const listActiveWarehousePurchaseIds=createServerFn({method:"GET"}).handler(async()=>{
 const {appPool}=await database();const r=await appPool.query("select purchase_ids,total_weight,dispatched_weight from public.warehouse_lots where status in ('hold','waiting_approval','approved')");
 const ids:string[]=[];for(const lot of r.rows){if(Number(lot.total_weight??0)-Number(lot.dispatched_weight??0)<=0.001)continue;ids.push(...(lot.purchase_ids??[]));}return [...new Set(ids)];
});

export const getPaymentsSourceData=createServerFn({method:"GET"}).handler(async()=>{
 const {appPool}=await database();
 const queries=[
  ["farmers","select id,name,mobile,whatsapp,previous_balance,previous_balance_paid,previous_balance_date,previous_balance_note,previous_balance_original from public.farmers order by name,id"],
  ["farms","select id,farmer_id,name,location,opening_balance,opening_balance_original,opening_balance_paid,opening_balance_date,opening_balance_note from public.farms order by name,id"],
  ["purchases","select p.id,p.purchase_date,p.order_no,p.receipt_no,p.gross_amount,p.amount_paid,p.pending_amount,p.payment_status,p.farmer_id,p.farm_id,p.dry_qty_kg,p.raw_qty_kg,p.net_weight,p.farm_name_snapshot,p.advance_adjusted_amount,p.total_sacks_used,p.drying_date,p.dry_sacks_count,f.name as farmer_name,fa.name as farm_name from public.purchases p left join public.farmers f on f.id=p.farmer_id left join public.farms fa on fa.id=p.farm_id order by p.purchase_date desc,p.id"],
  ["sorting","select id,sort_date,receipt_no,amount,amount_paid,pending_amount,payment_status,customer_name,notes from public.sorting order by sort_date desc,id"],
  ["warehousing","select id,entry_date,reference_no,farmer_name,total_amount,warehouse_charge,amount_received,pending_amount,payment_status from public.warehousing order by entry_date desc,id"],
  ["lots","select id,release_date,approval_date,last_collection_date,farmer_id,farmer_name,final_charge,rate_per_kg_per_day,storage_days_final,amount_received,pending_amount,payment_status,total_weight,dispatched_weight,status from public.warehouse_lots where status in ('approved','released') order by id"],
  ["sackReturns","select id,farmer_id,return_date,sacks_returned from public.sack_returns order by return_date desc,id"],
  ["sackPayments","select id,farmer_id,payment_date,sacks_paid,amount from public.sack_payments order by payment_date desc,id"],
  ["ledger","select p.*,f.name as farmer_name from public.payments p left join public.farmers f on f.id=p.farmer_id order by p.payment_date desc,p.created_at desc"],
 ] as const;
 type SourceKey = (typeof queries)[number][0];
 const entries=await Promise.all(queries.map(async([key,sql])=>[key,(await appPool.query(sql)).rows] as const));
 const source=Object.fromEntries(entries) as Record<SourceKey,any[]>;
 const ledger=source.ledger??[];
 const purchases=source.purchases??[];
 return {
  farmers:source.farmers,
  farms:source.farms,
  purchases:source.purchases,
  sorting:source.sorting,
  warehousing:source.warehousing,
  lots:source.lots,
  sackReturns:source.sackReturns,
  sackPayments:source.sackPayments,
  ledger:source.ledger,
  // Reuse the already-loaded source rows instead of issuing three duplicate full-table reads.
  openingPayments:ledger.filter((row:any)=>row.direction==="out").map((row:any)=>({
   farmer_id:row.farmer_id,amount:row.amount,reference_no:row.reference_no,notes:row.notes,direction:row.direction,
  })),
  sackUse:purchases.map((row:any)=>({
   id:row.id,farmer_id:row.farmer_id,purchase_date:row.purchase_date,drying_date:row.drying_date,
   total_sacks_used:row.total_sacks_used,dry_sacks_count:row.dry_sacks_count,
   farm_name_snapshot:row.farm_name_snapshot,farmer_name:row.farmer_name,
  })),
  paymentFacts:ledger.map((row:any)=>({
   id:row.id,payment_date:row.payment_date,amount:row.amount,direction:row.direction,
   farmer_id:row.farmer_id,party_name:row.party_name,
  })),
 };
});

export const getDashboardSnapshot=createServerFn({method:"GET"})
 .validator((x:{from:string;to:string;today:string;monthStart:string;twelveMonthsAgo:string})=>x)
 .handler(async({data})=>{
  const {appPool}=await database();
  const result=await appPool.query(`
   with
   today_stats as (
    select count(*)::int as count,
           count(distinct farmer_id)::int as farmers,
           coalesce(sum(gross_amount),0)::float8 as value
    from public.purchases where purchase_date=$1
   ),
   month_stats as (
    select coalesce(sum(gross_amount),0)::float8 as value,
           coalesce(sum(net_weight),0)::float8 as weight
    from public.purchases where purchase_date >= $2
   ),
   farmer_stats as (
    select count(*)::int as count from public.farmers
   ),
   chart_rows as (
    select date_trunc('month',purchase_date::date)::date as month_date,
           coalesce(sum(gross_amount),0)::float8 as revenue,
           coalesce(sum(amount_paid),0)::float8 as received,
           coalesce(sum(raw_qty_kg),0)::float8 as kg
    from public.purchases where purchase_date >= $3 group by 1
    union all
    select date_trunc('month',sort_date::date)::date,
           coalesce(sum(amount),0)::float8,
           coalesce(sum(amount_paid),0)::float8,
           0::float8
    from public.sorting where sort_date >= $3 group by 1
    union all
    select date_trunc('month',entry_date::date)::date,
           coalesce(sum(coalesce(total_amount,warehouse_charge,0)),0)::float8,
           coalesce(sum(amount_received),0)::float8,
           0::float8
    from public.warehousing where entry_date >= $3 group by 1
   ),
   monthly_chart as (
    select to_char(month_date,'YYYY-MM') as month_key,
           sum(revenue)::float8 as revenue,
           sum(received)::float8 as received,
           sum(kg)::float8 as kg
    from chart_rows group by month_date
   ),
   warehouse_stats as (
    select
      coalesce(sum(net_weight) filter(where status='in_storage'),0)::float8 as stock,
      coalesce(sum(warehouse_charge),0)::float8 as charges,
      count(*) filter(where status='in_storage')::int as active,
      coalesce(round(avg(storage_days)),0)::int as avg_days
    from public.warehousing where entry_date >= $4 and entry_date <= $5
   ),
   lifetime_stats as (
    select coalesce(sum(raw_qty_kg),0)::float8 as kg,
           coalesce(sum(gross_amount),0)::float8 as collection_amount,
           count(*)::int as collection_count,
           count(distinct farmer_id)::int as farmers
    from public.purchases
   ),
   lifetime_sorting as (
    select coalesce(sum(amount),0)::float8 as amount from public.sorting
   ),
   lifetime_warehouse as (
    select coalesce(sum(coalesce(total_amount,warehouse_charge,0)),0)::float8 as amount
    from public.warehousing
   ),
   stock_stats as (
    select
      coalesce(sum(greatest(0,coalesce(dry_qty_kg,0)-coalesce(dispatched_qty_kg,0))),0)::float8 as kg,
      count(*)::int as count,
      count(distinct farmer_id)::int as farmers
    from public.purchases
    where dry_qty_kg is not null
      and coalesce(dispatch_status,'') <> 'dispatched'
      and coalesce(dry_qty_kg,0)-coalesce(dispatched_qty_kg,0)>0
   ),
   recent_purchase as (
    select p.id,p.purchase_date,p.gross_amount,p.net_weight,p.payment_status,
           f.name as farmer_name,p.created_at
    from public.purchases p
    left join public.farmers f on f.id=p.farmer_id
    order by p.created_at desc limit 4
   ),
   recent_sorting as (
    select id,sort_date,customer_name,amount,payment_status,notes,created_at
    from public.sorting order by created_at desc limit 4
   ),
   recent_warehouse as (
    select id,entry_date,farmer_name,total_amount,warehouse_charge,payment_status,created_at
    from public.warehousing order by created_at desc limit 4
   ),
   period_purchases as (
    select gross_amount,raw_qty_kg,dry_qty_kg,farmer_id,amount_paid,pending_amount
    from public.purchases where purchase_date >= $6 and purchase_date <= $7
   ),
   period_sorting as (
    select amount,amount_paid,pending_amount,notes
    from public.sorting where sort_date >= $6 and sort_date <= $7
   ),
   period_warehouse as (
    select total_amount,warehouse_charge,amount_received,pending_amount
    from public.warehousing where entry_date >= $6 and entry_date <= $7
   ),
   godown_stats as (
    select
     count(*) filter(where status='waiting_approval')::int as waiting,
     coalesce(sum(greatest(0,coalesce(total_weight,0)-coalesce(dispatched_weight,0))) filter(where status='waiting_approval'),0)::float8 as waiting_kg,
     coalesce(sum(greatest(0,coalesce(total_weight,0)-coalesce(dispatched_weight,0))) filter(where status='approved'),0)::float8 as stored_kg
    from public.warehouse_lots where status in ('waiting_approval','approved')
   ),
   period_stats as (
    select
     (select count(*)::int from period_purchases) as row_count,
     coalesce((select sum(gross_amount) from period_purchases),0)::float8 as total_collection,
     coalesce((select sum(amount) from period_sorting where coalesce(notes,'') not ilike '[GRADING]%'),0)::float8 as total_sorting,
     coalesce((select sum(amount) from period_sorting where coalesce(notes,'') ilike '[GRADING]%'),0)::float8 as total_grading,
     coalesce((select sum(coalesce(total_amount,warehouse_charge,0)) from period_warehouse),0)::float8 as total_warehouse,
     coalesce((select sum(raw_qty_kg) from period_purchases),0)::float8 as total_qty,
     coalesce((select sum(dry_qty_kg) from period_purchases),0)::float8 as total_dry,
     coalesce((select sum(raw_qty_kg)/nullif(count(*),0) from period_purchases),0)::float8 as avg_weight,
     coalesce((select avg(raw_qty_kg/dry_qty_kg) from period_purchases where raw_qty_kg>0 and dry_qty_kg>0),0)::float8 as avg_ratio,
     (select count(distinct farmer_id)::int from period_purchases where farmer_id is not null) as total_farmers_period,
     (
      coalesce((select sum(amount_paid) from period_purchases),0)+
      coalesce((select sum(amount_paid) from period_sorting),0)+
      coalesce((select sum(amount_received) from period_warehouse),0)
     )::float8 as collected_amount,
     (
      coalesce((select sum(pending_amount) from period_purchases),0)+
      coalesce((select sum(pending_amount) from period_sorting),0)+
      coalesce((select sum(pending_amount) from period_warehouse),0)
     )::float8 as pending_amount
   )
   select
    (select to_jsonb(t) from today_stats t) as today,
    (select to_jsonb(t) from month_stats t) as monthly,
    (select to_jsonb(t) from farmer_stats t) as farmers,
    coalesce((select jsonb_agg(jsonb_build_object('month_key',month_key,'revenue',revenue,'received',received,'kg',kg) order by month_key) from monthly_chart),'[]'::jsonb) as monthly_chart,
    (select to_jsonb(t) from warehouse_stats t) as warehouse,
    (select to_jsonb(t) from lifetime_stats t) as lifetime,
    (select to_jsonb(t) from lifetime_sorting t) as lifetime_sorting,
    (select to_jsonb(t) from lifetime_warehouse t) as lifetime_warehouse,
    (select to_jsonb(t) from stock_stats t) as stock,
    coalesce((select jsonb_agg(jsonb_build_object(
      'id',id,'purchase_date',purchase_date,'gross_amount',gross_amount,'net_weight',net_weight,
      'payment_status',payment_status,'farmer',jsonb_build_object('name',farmer_name)
     ) order by created_at desc) from recent_purchase),'[]'::jsonb) as recent_p,
    coalesce((select jsonb_agg(to_jsonb(t) order by created_at desc) from recent_sorting t),'[]'::jsonb) as recent_s,
    coalesce((select jsonb_agg(to_jsonb(t) order by created_at desc) from recent_warehouse t),'[]'::jsonb) as recent_w,
    (select to_jsonb(t) from period_stats t) as period,
    (select to_jsonb(t) from godown_stats t) as godown
  `,[
   data.today,data.monthStart,data.twelveMonthsAgo,data.from,data.to,data.from,data.to
  ]);
  const row=result.rows[0]??{};
  const period=row.period??{};
  const fromMs=Date.parse(data.from+"T00:00:00Z");
  const toMs=Date.parse(data.to+"T00:00:00Z");
  const daysInRange=Number.isFinite(fromMs)&&Number.isFinite(toMs)
   ?Math.max(1,Math.round((toMs-fromMs)/86400000)+1):1;
  const analytics={
   totalCollection:Number(period.total_collection??0),
   totalSorting:Number(period.total_sorting??0),
   totalGrading:Number(period.total_grading??0),
   totalWarehouse:Number(period.total_warehouse??0),
   totalQty:Number(period.total_qty??0),
   totalDry:Number(period.total_dry??0),
   avgWeight:Number(period.avg_weight??0),
   avgRatio:Number(period.avg_ratio??0),
   totalFarmersPeriod:Number(period.total_farmers_period??0),
   avgFarmers:Number(period.total_farmers_period??0)/daysInRange,
   collectedAmount:Number(period.collected_amount??0),
   pendingAmount:Number(period.pending_amount??0),
   overallAmount:Number(period.total_collection??0)+Number(period.total_sorting??0)+Number(period.total_grading??0)+Number(period.total_warehouse??0),
   count:Number(period.row_count??0),
  };
  const godown={
   waiting:Number(row.godown?.waiting??0),
   waitingKg:Number(row.godown?.waiting_kg??0),
   storedKg:Number(row.godown?.stored_kg??0),
  };
  return {
   today:row.today??{count:0,farmers:0,value:0},
   monthly:row.monthly??{value:0,weight:0},
   farmers:row.farmers??{count:0},
   monthlyChart:row.monthly_chart??[],
   warehouse:row.warehouse??{stock:0,charges:0,active:0,avg_days:0},
   lifetime:{
    kg:Number(row.lifetime?.kg??0),
    amount:Number(row.lifetime?.collection_amount??0)+Number(row.lifetime_sorting?.amount??0)+Number(row.lifetime_warehouse?.amount??0),
    farmers:Number(row.lifetime?.farmers??0),
    count:Number(row.lifetime?.collection_count??0),
   },
   stock:row.stock??{kg:0,count:0,farmers:0},
   recentP:row.recent_p??[],
   recentS:row.recent_s??[],
   recentW:row.recent_w??[],
   analytics,godown,
  };
 });
export const getDashboardGodownSummary=createServerFn({method:"GET"}).handler(async()=>{
 const {appPool}=await database();
 const result=await appPool.query(`
  select
   count(*) filter (where status='waiting_approval')::int as waiting,
   coalesce(sum(greatest(0,coalesce(total_weight,0)-coalesce(dispatched_weight,0))) filter (where status='waiting_approval'),0)::numeric as "waitingKg",
   coalesce(sum(greatest(0,coalesce(total_weight,0)-coalesce(dispatched_weight,0))) filter (where status='approved'),0)::numeric as "storedKg"
  from public.warehouse_lots
  where status in ('waiting_approval','approved')
 `);
 const row=result.rows[0]??{};
 return {
  waiting:Number(row.waiting??0),
  waitingKg:Number(row.waitingKg??0),
  storedKg:Number(row.storedKg??0),
 };
});

export const getDashboardPeriodData=createServerFn({method:"GET"})
 .validator((x:{from:string;to:string})=>x)
 .handler(async({data})=>{
  const {appPool}=await database();
  const [purchasesResult,sortingResult,warehouseResult]=await Promise.all([
   appPool.query(
    "select purchase_date,gross_amount,raw_qty_kg,rate,dry_qty_kg,dispatch_status,amount_paid,pending_amount,farmer_id,additional_charges from public.purchases where purchase_date >= $1 and purchase_date <= $2",
    [data.from,data.to],
   ),
   appPool.query(
    "select sort_date,amount,amount_paid,pending_amount,additional_charges,notes from public.sorting where sort_date >= $1 and sort_date <= $2",
    [data.from,data.to],
   ),
   appPool.query(
    "select entry_date,total_amount,warehouse_charge,amount_received,pending_amount from public.warehousing where entry_date >= $1 and entry_date <= $2",
    [data.from,data.to],
   ),
  ]);

  // Keep the same aggregate contract consumed by the dashboard cards.
  // The Supabase implementation calculated these values in the browser;
  // this Neon server function must return the aggregates, not the raw arrays.
  const p=purchasesResult.rows as Array<Record<string,unknown>>;
  const s=sortingResult.rows as Array<Record<string,unknown>>;
  const w=warehouseResult.rows as Array<Record<string,unknown>>;
  const sum=(rows:Array<Record<string,unknown>>,key:string)=>rows.reduce((total,row)=>total+Number(row[key]??0),0);

  const totalCollection=sum(p,"gross_amount");
  const totalSorting=s
   .filter(row=>!/^\[GRADING\]/i.test(String(row.notes??"")))
   .reduce((total,row)=>total+Number(row.amount??0),0);
  const totalGrading=s
   .filter(row=>/^\[GRADING\]/i.test(String(row.notes??"")))
   .reduce((total,row)=>total+Number(row.amount??0),0);
  const totalWarehouse=w.reduce((total,row)=>total+Number(row.total_amount??row.warehouse_charge??0),0);
  const totalQty=sum(p,"raw_qty_kg");
  const totalDry=sum(p,"dry_qty_kg");
  const avgWeight=p.length?totalQty/p.length:0;
  const ratioRows=p.filter(row=>Number(row.raw_qty_kg??0)>0&&Number(row.dry_qty_kg??0)>0);
  const avgRatio=ratioRows.length
   ?ratioRows.reduce((total,row)=>total+Number(row.raw_qty_kg)/Number(row.dry_qty_kg),0)/ratioRows.length
   :0;
  const totalFarmersPeriod=new Set(p.map(row=>row.farmer_id).filter(Boolean)).size;
  const fromMs=Date.parse(data.from+"T00:00:00Z");
  const toMs=Date.parse(data.to+"T00:00:00Z");
  const daysInRange=Number.isFinite(fromMs)&&Number.isFinite(toMs)
   ?Math.max(1,Math.round((toMs-fromMs)/86400000)+1)
   :1;
  const avgFarmers=totalFarmersPeriod/daysInRange;
  const collectedAmount=sum(p,"amount_paid")+sum(s,"amount_paid")+sum(w,"amount_received");
  const pendingAmount=sum(p,"pending_amount")+sum(s,"pending_amount")+sum(w,"pending_amount");
  const overallAmount=totalCollection+totalSorting+totalGrading+totalWarehouse;

  return {
   totalCollection,totalSorting,totalGrading,totalWarehouse,
   totalQty,totalDry,avgWeight,avgRatio,
   totalFarmersPeriod,avgFarmers,
   collectedAmount,pendingAmount,overallAmount,count:p.length,
  };
 });

export const listManualWarehouseHistory=createServerFn({method:"GET"}).handler(async()=>{
 const {appPool}=await database();const r=await appPool.query("select * from public.warehousing order by entry_date desc limit 500");return r.rows;
});
export const listSortingHistory=createServerFn({method:"GET"}).validator((x:{from?:string;to?:string})=>x).handler(async({data})=>{
 const {appPool}=await database();const vals:any[]=[];const where:string[]=[];
 if(data.from){vals.push(data.from);where.push("sort_date >= $"+vals.length);}
 if(data.to){vals.push(data.to);where.push("sort_date <= $"+vals.length);}
 const r=await appPool.query("select * from public.sorting "+(where.length?"where "+where.join(" and "):"")+" order by sort_date desc,created_at desc",vals);return {rows:r.rows,total:r.rowCount??r.rows.length};
});
export const deleteSortingHistoryEntry=createServerFn({method:"POST"}).validator((x:{id:string})=>x).handler(async({data})=>{
 const {appPool}=await database(true);await appPool.query("delete from public.sorting where id=$1",[data.id]);return {ok:true};
});

export const savePaymentLedgerEntry=createServerFn({method:"POST"}).validator((x:{id?:string|null;payload:Record<string,unknown>})=>x).handler(async({data})=>{
 const {appPool,userId}=await database(true);const allowed=["payment_date","kind","direction","farmer_id","party_name","amount","method","reference_no","notes"];const keys=allowed.filter(k=>Object.prototype.hasOwnProperty.call(data.payload,k));const vals=keys.map(k=>data.payload[k]);
 if(data.id){
  const existing=await appPool.query("select notes from public.payments where id=$1 for update",[data.id]);
  if(!existing.rows[0])throw new Error("Payment entry not found");
  const existingNotes=String(existing.rows[0].notes??"");
  if(existingNotes.includes("ROUTES_PAYMENT_ALLOCATION_V1:")||existingNotes.includes("ROUTES_FARMER_SUMMARY_PAYMENT_V1:")){
   throw new Error("This payment is linked to receivables. Delete it and record the corrected payment instead of editing its allocation.");
  }
  await appPool.query("update public.payments set "+keys.map((k,i)=>k+"=$"+(i+1)).join(",")+",updated_at=now() where id=$"+(keys.length+1),[...vals,data.id]);
 }else{
  keys.push("created_by");vals.push(userId);
  await appPool.query("insert into public.payments ("+keys.join(",")+") values ("+keys.map((_,i)=>"$"+(i+1)).join(",")+")",vals);
 }
 return {ok:true};
});


/**
 * Payment allocations are committed with their ledger rows in one PostgreSQL
 * transaction. Only known receivable tables/columns are accepted from clients.
 */
export const processPaymentTransaction=createServerFn({method:"POST"}).validator((x:{
 mode:"single"|"bulk"|"farmer_summary"|"delete";
 payment?:Record<string,unknown>;
 allocations?:Array<{source:string;id:string;farmer_id?:string|null;farm_id?:string|null;amount:number;total?:number;paid?:number;advanceAdjusted?:number;autoAdvanceApplied?:number;advanceUsed?:number;sack_payment_id?:string}>;
 advanceAmount?:number;
 paymentId?:string;
})=>x).handler(async({data})=>{
 const {appPool,userId}=await database(true);
 const c=await appPool.connect();
 const round=(n:number)=>Math.round(n*100)/100;
 const tableFor=(source:string)=>{
  if(source==="godown")return {table:"warehouse_lots",paid:"amount_received",total:"final_charge"};
  if(source==="warehouse")return {table:"warehousing",paid:"amount_received",total:"total_amount"};
  if(source==="sorting"||source==="grading")return {table:"sorting",paid:"amount_paid",total:"amount"};
  if(source==="collection"||source==="drying")return {table:"purchases",paid:"amount_paid",total:"gross_amount"};
  throw new Error("Unsupported payment source");
 };
 try {
  await c.query("begin");
  if(data.mode==="delete"){
   if(!data.paymentId)throw new Error("Payment entry not found");
   const found=await c.query("select * from public.payments where id=$1 for update",[data.paymentId]);
   const payment=found.rows[0];if(!payment)throw new Error("Payment entry not found");
   const notes=String(payment.notes??"");
   const marker=notes.includes("ROUTES_PAYMENT_ALLOCATION_V1:")?"ROUTES_PAYMENT_ALLOCATION_V1:":notes.includes("ROUTES_FARMER_SUMMARY_PAYMENT_V1:")?"ROUTES_FARMER_SUMMARY_PAYMENT_V1:":null;
   if(payment.direction==="out"&&marker){
    const raw=notes.slice(notes.indexOf(marker)+marker.length).trim();
    let parsed:any;try{parsed=JSON.parse(raw);}catch{throw new Error("Could not read Farmer Summary payment allocation data");}
    for(const a of parsed.allocations??[]){
     const amount=Math.max(0,Number(a.amount??0));if(amount<=0.005)continue;
     if(a.source==="previous_balance"){
      const farmId=a.farm_id??(String(a.id).startsWith("opening-farm-")?String(a.id).slice(13):null);
      if(farmId)await c.query("update public.farms set opening_balance_paid=greatest(0,coalesce(opening_balance_paid,0)-$1) where id=$2",[amount,farmId]);
      else if(parsed.farmer_id??payment.farmer_id)await c.query("update public.farmers set previous_balance_paid=greatest(0,coalesce(previous_balance_paid,0)-$1) where id=$2",[amount,parsed.farmer_id??payment.farmer_id]);
      continue;
     }
     if(a.source==="sack"){
      if(a.sack_payment_id) await c.query("delete from public.sack_payments where id=$1",[a.sack_payment_id]);
      continue;
     }
     const t=tableFor(a.source);
     const row=await c.query("select "+t.paid+","+t.total+" from public."+t.table+" where id=$1 for update",[a.id]);
     if(!row.rows[0])continue;
     const reverseAmount=amount+Math.max(0,Number(a.advanceUsed??0))+Math.max(0,Number(a.autoAdvanceApplied??0));
     const paid=Math.max(0,Number(row.rows[0][t.paid]??0)-reverseAmount);
     const pending=Math.max(0,Number(row.rows[0][t.total]??0)-paid);
     if(a.source==="collection") await c.query("update public.purchases set amount_paid=$1,pending_amount=$2,payment_status=$3,advance_adjusted_amount=greatest(0,coalesce(advance_adjusted_amount,0)-$4) where id=$5",[paid,pending,pending<=0.005?"paid":paid>0.005?"partial":"pending",Math.max(0,Number(a.advanceUsed??0)),a.id]);
     else await c.query("update public."+t.table+" set "+t.paid+"=$1,pending_amount=$2,payment_status=$3 where id=$4",[paid,pending,pending<=0.005?"paid":paid>0.005?"partial":"pending",a.id]);
    }
   } else if(payment.direction==="out"&&payment.farmer_id&&String(payment.reference_no??"").toLowerCase()==="opening balance"){
    await c.query("update public.farmers set previous_balance_paid=greatest(0,coalesce(previous_balance_paid,0)-$1) where id=$2",[Number(payment.amount??0),payment.farmer_id]);
   } else if(payment.direction==="out"&&payment.farmer_id&&payment.reference_no){
    const p=await c.query("select id,gross_amount,amount_paid from public.purchases where farmer_id=$1 and (receipt_no=$2 or order_no=$2) order by case when receipt_no=$2 then 0 else 1 end limit 1 for update",[payment.farmer_id,payment.reference_no]);
    if(p.rows[0]){
     const paid=Math.max(0,Number(p.rows[0].amount_paid??0)-Number(payment.amount??0));
     const pending=Math.max(0,Number(p.rows[0].gross_amount??0)-paid);
     await c.query("update public.purchases set amount_paid=$1,pending_amount=$2,payment_status=$3 where id=$4",[paid,pending,pending<=0.005?"paid":paid>0.005?"partial":"pending",p.rows[0].id]);
    }
   }
   await c.query("delete from public.payments where id=$1",[data.paymentId]);
   await c.query("commit");return {ok:true};
  }
  const payment=data.payment??{};
  const allocations=data.allocations??[];
  if(!allocations.length)throw new Error("No payment allocations supplied");
  for(const a of allocations){
   const amount=round(Number(a.amount));if(!Number.isFinite(amount)||amount<=0)throw new Error("Invalid payment allocation");
   if(a.source==="previous_balance"){
    if(!a.farmer_id)throw new Error("Previous balance is not linked to a farmer");
    if(a.farm_id){
     const row=await c.query("select opening_balance,opening_balance_paid from public.farms where id=$1 for update",[a.farm_id]);
     if(!row.rows[0])throw new Error("Farm not found");
     const total=Math.max(0,Number(a.total??row.rows[0].opening_balance??0));
     const paid=Math.min(total,round(Number(row.rows[0].opening_balance_paid??a.paid??0)+amount));
     await c.query("update public.farms set opening_balance_paid=$1 where id=$2",[paid,a.farm_id]);
    }else{
     const row=await c.query("select previous_balance,previous_balance_paid from public.farmers where id=$1 for update",[a.farmer_id]);
     if(!row.rows[0])throw new Error("Farmer not found");
     const total=Math.max(0,Number(a.total??row.rows[0].previous_balance??0));
     const paid=Math.min(total,round(Number(row.rows[0].previous_balance_paid??a.paid??0)+amount));
     await c.query("update public.farmers set previous_balance_paid=$1 where id=$2",[paid,a.farmer_id]);
    }
    continue;
   }
   if(a.source==="sack"){
    const sack=await c.query("insert into public.sack_payments(farmer_id,payment_date,sacks_paid,rate_per_sack,amount,method,notes,created_by) values($1,$2,$3,$4,$5,$6,$7,$8) returning id",[a.farmer_id??null,payment.payment_date,Math.round(amount/40),40,amount,payment.method??null,payment.notes??"Sack charges payment",userId]);
    a.sack_payment_id=sack.rows[0]?.id;
    continue;
   }
   const t=tableFor(a.source);
   const row=await c.query("select "+t.paid+","+t.total+" from public."+t.table+" where id=$1 for update",[a.id]);
   if(!row.rows[0])throw new Error("Receivable not found: "+a.id);
   const total=Math.max(0,Number(a.total??row.rows[0][t.total]??0));
   const oldPaid=Math.max(0,Number(row.rows[0][t.paid]??a.paid??0));
   const advance=a.source==="collection"?Math.max(0,Number(a.autoAdvanceApplied??0))+Math.max(0,Number(a.advanceUsed??0)):0;
   const paid=Math.min(total,round(oldPaid+advance+amount));
   const pending=round(Math.max(0,total-paid));
   const fields=[t.paid+"=$1","pending_amount=$2","payment_status=$3"];
   const values:any[]=[paid,pending,pending<=0.005?"paid":paid>0.005?"partial":"pending"];
   if(a.source==="collection"&&Number(a.advanceAdjusted??0)>0){values.push(Math.min(total,Math.max(0,Number(a.advanceAdjusted))));fields.push("advance_adjusted_amount=$"+values.length);}
   values.push(a.id);
   await c.query("update public."+t.table+" set "+fields.join(",")+",updated_at=now() where id=$"+values.length,values);
  }
  if(data.mode==="farmer_summary"||data.mode==="bulk"||data.mode==="single"){
   const marker="ROUTES_PAYMENT_ALLOCATION_V1:"+JSON.stringify({farmer_id:payment.farmer_id,allocations,advanceAmount:round(Number(data.advanceAmount??0)),mode:data.mode});
   payment.notes=[String(payment.notes??"Payment allocation"),marker].join("\n");
  }
  const cashAmount=round(Number(payment.amount??0));
  if(cashAmount>0){
   await c.query("insert into public.payments(payment_date,kind,direction,farmer_id,party_name,amount,method,reference_no,notes,created_by) values($1,$2,'out',$3,$4,$5,$6,$7,$8,$9)",[
    payment.payment_date,payment.kind??"collection",payment.farmer_id??null,payment.party_name??null,cashAmount,payment.method??null,payment.reference_no??null,payment.notes??null,userId
   ]);
  }
  await c.query("commit");return {ok:true,recordedCount:allocations.length,amount:cashAmount};
 }catch(e){await c.query("rollback");throw e;}finally{c.release();}
});


export const updateWarehouseLotStatus=createServerFn({method:"POST"})
 .validator((x:{lotId:string;status:"approved"|"rejected";approvalDate?:string})=>x)
 .handler(async({data})=>{
  const {appPool,userId}=await database(true);
  if(data.status==="approved"){
   if(!data.approvalDate||!/^\\d{4}-\\d{2}-\\d{2}$/.test(data.approvalDate))throw new Error("Select a valid approval date");
   const now=new Date();
   const r=await appPool.query("update public.warehouse_lots set status='approved',approval_date=$1,approval_time=$2,approved_by=$3,approved_by_name=(select email from auth.user where id=$3) where id=$4 and status in ('waiting_approval','hold') returning id",[data.approvalDate,now.toTimeString().slice(0,8),userId,data.lotId]);
   if(!r.rowCount)throw new Error("Warehouse lot is no longer awaiting approval");
  }else{
   const r=await appPool.query("update public.warehouse_lots set status='rejected',rejected_at=now() where id=$1 and status in ('waiting_approval','hold') returning id",[data.lotId]);
   if(!r.rowCount)throw new Error("Warehouse lot cannot be rejected in its current status");
  }
  return {ok:true};
 });
export const getWarehouseReleaseSources=createServerFn({method:"GET"})
 .validator((x:{lotIds:string[];purchaseIds:string[]})=>x)
 .handler(async({data})=>{
  const {appPool}=await database();
  const [warehouse,collections]=await Promise.all([
   data.lotIds.length?appPool.query("select distinct lot_id from public.warehouse_lot_dispatches where lot_id=any($1::uuid[])",[data.lotIds]):Promise.resolve({rows:[]}),
   data.purchaseIds.length?appPool.query("select distinct purchase_id from public.purchase_dispatches where purchase_id=any($1::uuid[])",[data.purchaseIds]):Promise.resolve({rows:[]}),
  ]);
  return {warehouseLotIds:warehouse.rows.map((r:any)=>r.lot_id),collectionPurchaseIds:collections.rows.map((r:any)=>r.purchase_id)};
 });
export const getFarmerContactForLot=createServerFn({method:"GET"})
 .validator((x:{farmerId:string})=>x)
 .handler(async({data})=>{
  const {appPool}=await database();
  const r=await appPool.query("select mobile,whatsapp from public.farmers where id=$1",[data.farmerId]);
  return r.rows[0]??null;
 });
