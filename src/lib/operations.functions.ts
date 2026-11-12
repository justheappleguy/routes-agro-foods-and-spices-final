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
  appPool.query("select p.id,p.order_no,p.receipt_no,p.purchase_date,p.drying_date,p.farmer_id,p.total_sacks_used,p.dry_sacks_count,p.farm_name_snapshot,f.name as farmer_name from public.purchases p left join public.farmers f on f.id=p.farmer_id order by p.purchase_date desc limit 1000"),
  appPool.query("select r.id,r.farmer_id,r.return_date,r.sacks_returned,r.notes,f.name as farmer_name from public.sack_returns r left join public.farmers f on f.id=r.farmer_id order by r.return_date desc limit 1000"),
  appPool.query("select p.id,p.farmer_id,p.payment_date,p.sacks_paid,p.rate_per_sack,p.amount,p.method,p.notes,f.name as farmer_name from public.sack_payments p left join public.farmers f on f.id=p.farmer_id order by p.payment_date desc limit 1000")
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
 const r=await appPool.query(`select p.id,p.order_no,p.receipt_no,p.purchase_date,p.raw_qty_kg,p.bags,p.sacks_count,p.dryer_no,p.drying_date,p.drying_time,p.polishing_date,p.polishing_time,p.dry_qty_kg,p.dry_sacks_count,p.total_sacks_used,p.drying_ratio,p.dispatch_status,p.collection_status,p.dispatched_qty_kg,p.dispatch_date,p.updated_at,p.farm_name_snapshot,fa.name as farm_name,f.name as farmer_name,f.mobile as farmer_mobile
 from public.purchases p left join public.farms fa on fa.id=p.farm_id left join public.farmers f on f.id=p.farmer_id order by p.purchase_date desc,p.created_at desc,p.id asc`);
 const approved=await appPool.query("select purchase_ids from public.warehouse_lots where status='approved'");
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
