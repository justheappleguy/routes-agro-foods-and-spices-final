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
