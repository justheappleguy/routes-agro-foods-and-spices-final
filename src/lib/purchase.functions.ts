import { createServerFn } from "@tanstack/react-start";

async function getDatabase() {
  const [{ auth }, { appPool }, { getRequestHeaders }] = await Promise.all([
    import("@/lib/auth.server"),
    import("@/lib/db.server"),
    import("@tanstack/react-start/server"),
  ]);
  const session = await auth.api.getSession({ headers: getRequestHeaders() });
  if (!session) throw new Error("Unauthorized");
  const roles = await appPool.query("select role::text as role from public.user_roles where user_id = $1", [session.user.id]);
  if (!roles.rowCount) throw new Error("Forbidden");
  return { appPool, userId: session.user.id };
}

export const listCollectionFarmers = createServerFn({method:"GET"}).handler(async()=>{
 const {appPool}=await getDatabase();
 const r=await appPool.query("select id,name,mobile,whatsapp,district,default_rate_per_kg,collection_charge from public.farmers order by name");
 return r.rows;
});
export const listCollectionFarms = createServerFn({method:"GET"}).validator((x:{farmerId:string})=>x).handler(async({data})=>{
 const {appPool}=await getDatabase();
 const r=await appPool.query("select id,name,location,transportation_fee from public.farms where farmer_id=$1 order by name",[data.farmerId]); return r.rows;
});
export const getCurrentCollectionFarmer = createServerFn({method:"GET"}).validator((x:{farmerId:string})=>x).handler(async({data})=>{
 const {appPool}=await getDatabase(); const r=await appPool.query("select id,name,mobile,whatsapp,district,default_rate_per_kg,collection_charge from public.farmers where id=$1",[data.farmerId]); return r.rows[0]??null;
});
export const getApprovedWarehousePurchaseIds = createServerFn({method:"GET"}).handler(async()=>{
 const {appPool}=await getDatabase(); const r=await appPool.query("select purchase_ids from public.warehouse_lots where status='approved'");
 return r.rows.flatMap(row=>row.purchase_ids??[]);
});
export const getRecentCollections = createServerFn({method:"GET"}).validator((x:{page:number;pageSize:number;search:string})=>x).handler(async({data})=>{
 const {appPool}=await getDatabase(); const offset=Math.max(0,data.page)*data.pageSize; const term=data.search.trim();
 const params:unknown[]=[]; let where="";
 if(term){params.push(`%${term}%`); where="where p.order_no ilike $1 or p.receipt_no ilike $1 or p.farm_name_snapshot ilike $1 or f.name ilike $1";}
 const count=await appPool.query(`select count(*)::int as total from public.purchases p left join public.farmers f on f.id=p.farmer_id ${where}`,params);
 params.push(data.pageSize,offset);
 const rows=await appPool.query(`select p.id,p.order_no,p.receipt_no,p.purchase_date,p.bags,p.sacks_count,p.total_sacks_used,p.dry_sacks_count,p.raw_qty_kg,p.rate,p.gross_amount,p.amount_paid,p.pending_amount,p.payment_status,p.used_transportation,p.dispatch_status,p.dispatch_type,p.dispatch_date,p.dry_qty_kg,p.dispatched_qty_kg,p.polishing_date,p.drying_date,p.collection_status,p.additional_charges,p.additional_comments,p.remarks,p.farmer_id,p.farm_id,p.farm_name_snapshot,p.transportation_rate_used,p.transportation_amount,p.collection_charge,p.transport_fee_per_kg,p.updated_at, jsonb_build_object('name',fa.name,'location',fa.location) as farm, jsonb_build_object('id',f.id,'name',f.name,'mobile',f.mobile,'whatsapp',f.whatsapp,'district',f.district) as farmer from public.purchases p left join public.farms fa on fa.id=p.farm_id left join public.farmers f on f.id=p.farmer_id ${where} order by p.created_at desc limit $${params.length-1} offset $${params.length}`,params);
 return {rows:rows.rows,total:count.rows[0]?.total??0};
});


export const getSavedCollectionDetails = createServerFn({method:"GET"}).validator((x:{id:string})=>x).handler(async({data})=>{
 const {appPool}=await getDatabase();
 const r=await appPool.query("select order_no,receipt_no,drying_ratio from public.purchases where id=$1",[data.id]);
 return r.rows[0]??null;
});

export const syncCollectionWarehouseLots = createServerFn({method:"POST"}).handler(async()=>{
 const {appPool}=await getDatabase();
 await appPool.query("select public.sync_warehouse_lots()");
 return {ok:true};
});

export const deleteCollectionPurchase = createServerFn({method:"POST"}).validator((x:{id:string})=>x).handler(async({data})=>{
 const {appPool,userId}=await getDatabase();
 const roleResult=await appPool.query("select role::text as role from public.user_roles where user_id=$1",[userId]);
 const roles=roleResult.rows.map((r:any)=>r.role);
 if(!roles.some((role:string)=>["admin","owner"].includes(role))) throw new Error("Only an administrator or owner can delete collection entries");
 await appPool.query("delete from public.purchases where id=$1",[data.id]);
 return {ok:true};
});


/** Save collection rows and allocate historical farmer advances atomically in Neon. */
export const saveCollectionPurchase = createServerFn({method:"POST"})
 .validator((x:{payload:Record<string,unknown>;editingId?:string|null;requestedStatus:"paid"|"partial"|"pending";requestedAmountPaid:number;total:number})=>x)
 .handler(async({data})=>{
  const {appPool,userId}=await getDatabase();
  const client=await appPool.connect();
  try {
   await client.query("begin");
   const role=await client.query("select role::text as role from public.user_roles where user_id=$1",[userId]);
   if(!role.rows.some((r:any)=>["admin","owner","staff"].includes(r.role))) throw new Error("You do not have permission to save collection entries");
   const p={...data.payload};
   const farmerId=String(p.farmer_id??"");
   if(!farmerId) throw new Error("Farmer is required");
   const farmer=await client.query("select previous_balance,previous_balance_original from public.farmers where id=$1 for update",[farmerId]);
   if(!farmer.rowCount) throw new Error("Farmer not found");
   let advanceAdjusted=0;
   if(data.editingId){
    const old=await client.query("select dry_qty_kg,farmer_id from public.purchases where id=$1 for update",[data.editingId]);
    if(!old.rowCount || String(old.rows[0].farmer_id)!==farmerId) throw new Error("Collection entry not found for this farmer");
    const dry=Number(old.rows[0].dry_qty_kg??0);
    if(dry>0) p.drying_ratio=Number(p.raw_qty_kg??0)/dry;
    delete p.advance_adjusted_amount;
    p.updated_at=new Date().toISOString();
   } else {
    const farms=await client.query("select opening_balance,opening_balance_original from public.farms where farmer_id=$1",[farmerId]);
    let opening=0;
    if(farms.rows.length){
      opening=farms.rows.reduce((s:number,r:any)=>s+Number(r.opening_balance_original!=null?r.opening_balance_original:r.opening_balance??0),0);
    } else {
      opening=Number(farmer.rows[0].previous_balance_original!=null?farmer.rows[0].previous_balance_original:farmer.rows[0].previous_balance??0);
    }
    const prior=await client.query(
      "select coalesce(sum(greatest(coalesce(gross_amount,0),0)),0) as purchases from public.purchases where farmer_id=$1 and purchase_date <= $2",
      [farmerId,p.purchase_date]);
    const outgoing=await client.query(
      "select coalesce(sum(greatest(coalesce(amount,0),0)),0) as payments from public.payments where farmer_id=$1 and direction='out' and payment_date <= $2",
      [farmerId,p.purchase_date]);
    const balance=opening+Number(prior.rows[0].purchases??0)-Number(outgoing.rows[0].payments??0);
    advanceAdjusted=Math.min(Math.max(0,-balance),Math.max(0,Number(data.total)||0));
    let cash=data.requestedStatus==="paid"?Number(data.total)||0:data.requestedStatus==="partial"?Number(data.requestedAmountPaid)||0:0;
    if(data.requestedStatus==="partial" && cash<=0) throw new Error("Enter Amount Paid for partial payment");
    cash=Math.min(cash,Math.max(0,(Number(data.total)||0)-advanceAdjusted));
    const paid=Math.min(Number(data.total)||0,advanceAdjusted+cash);
    const pending=Math.max(0,(Number(data.total)||0)-paid);
    p.payment_status=pending<=0.005?"paid":paid>0?"partial":"pending";
    p.amount_paid=paid;
    p.pending_amount=pending;
    p.advance_adjusted_amount=advanceAdjusted;
    p.staff_id=userId;
    p.collection_status="in_process";
   }
   const allowedColumns=new Set(["purchase_date","farmer_id","farm_id","farm_name_snapshot","product_id","bags","gross_weight","net_weight","rate","gross_amount","final_amount","used_transportation","collection_charge","transportation_amount","transportation_rate_used","transport_fee_per_kg","payment_status","amount_paid","pending_amount","advance_adjusted_amount","additional_charges","additional_comments","remarks","raw_qty_kg","staff_id","collection_status","drying_ratio","updated_at"]);
   const keys=Object.keys(p).filter(k=>allowedColumns.has(k) && p[k]!==undefined);
   if(!keys.length) throw new Error("No collection fields were provided");
   const values=keys.map(k=>p[k]);
   let savedId:string;
   if(data.editingId){
    const assignments=keys.map((k,i)=>`${k}=$${i+1}`).join(",");
    const result=await client.query(`update public.purchases set ${assignments} where id=$${keys.length+1} returning id`,[...values,data.editingId]);
    if(!result.rowCount) throw new Error("Collection entry not found");
    savedId=result.rows[0].id;
   } else {
    const result=await client.query(`insert into public.purchases (${keys.join(",")}) values (${keys.map((_,i)=>`$${i+1}`).join(",")}) returning id`,values);
    savedId=result.rows[0].id;
   }
   await client.query("select public.sync_warehouse_lots()");
   await client.query("commit");
   return {id:savedId,advanceAdjusted};
  } catch(e) {
   await client.query("rollback");
   throw e;
  } finally {client.release();}
 });
