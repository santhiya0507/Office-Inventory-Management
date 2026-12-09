import { connectionOptions } from './packages/db/src/connection.mjs';
// Run from the office-inventory-source root using Node 22+.
// Default = transactional preview; --apply commits. Existing records are never updated
// except optional demo opening stock on a new, empty catalog item.
import pg from 'pg';
import { randomUUID } from 'node:crypto';
const args = process.argv.slice(2);
const apply = args.includes('--apply');
const demo = args.includes('--demo');
const list = args.includes('--list');
const managerId = args.find(x => x.startsWith('--manager-id='))?.slice(13);
const zoneId = args.find(x => x.startsWith('--zone-id='))?.slice(10);
const due = args.find(x => x.startsWith('--due='))?.slice(6);
if (args.some(x => !['--apply', '--demo', '--list'].includes(x) && !['--due=', '--manager-id=', '--zone-id='].some(prefix => x.startsWith(prefix)))) throw new Error('Unknown argument. Use --list, --manager-id=ID, --zone-id=ID, --apply, --demo, or --due=YYYY-MM-DD.');
if (list && (apply || demo)) throw new Error('--list is read-only; do not combine it with --apply or --demo.');
if (managerId === '' || zoneId === '') throw new Error('Supply a nonempty manager or zone ID.');
if (demo && (!due || !/^\d{4}-\d{2}-\d{2}$/.test(due) || !Number.isFinite(Date.parse(due)) || new Date(due).toISOString().slice(0,10) !== due || due < new Date().toISOString().slice(0,10))) throw new Error('Demo allocations require a valid future return date: --due=YYYY-MM-DD');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing. Run from the project root with node --env-file=.env.');
const employees = ['Lavanya','Hari Priya','Bhavani','Mathew Fedrick','Naveen','Hari Dharsan','Karthikeyan','Abinaya','Santhiya','Mathiyazhagan','Abdul Rahim'];
const catalog = [
  { sku:'OFFICE-MON', name:'Computer Monitor', category:'Electronics', model:'monitor', count:64, prefix:'MON' },
  { sku:'OFFICE-CHR', name:'Black Office Chair', category:'Furniture', model:'chair', count:64, prefix:'CHR' },
  { sku:'OFFICE-DSK', name:'Wooden Workstation Desk', category:'Furniture', model:'desk', count:8, prefix:'DSK' },
  { sku:'OFFICE-LTP', name:'Laptop', category:'Electronics', model:'laptop', count:demo?11:0, prefix:'LTP' },
  { sku:'OFFICE-LKR', name:'Three-drawer Locker', category:'Furniture', demoStock:64 },
  { sku:'OFFICE-KBD', name:'Keyboard', category:'Accessories', demoStock:64 },
  { sku:'OFFICE-MSE', name:'Mouse', category:'Accessories', demoStock:64 },
  { sku:'OFFICE-PAP', name:'A4 Paper', category:'Stationery' },
  { sku:'OFFICE-PEN', name:'Ballpoint Pen', category:'Stationery' },
];
const pool = new pg.Pool(connectionOptions(process.env.DATABASE_URL));
let client;
const stats = { categories:0, zones:0, employees:0, catalogItems:0, assets:0, linkedSceneStations:0, stockMovements:0, allocations:0 };
const notes = [];
const q = (sql, params=[]) => client.query(sql, params);
async function rows(sql,params){ return (await q(sql,params)).rows; }
async function audit(action,entity,actor){ await q('insert into activity_logs (manager_id,action,entity_id,request_id) values ($1,$2,$3,$4)',[actor,action,entity,randomUUID()]); }
async function created(stat,action,row,actor){ stats[stat]++; await audit(action,row.id,actor); return row; }
function one(matches, label){ if(matches.length>1) throw new Error(`Multiple existing matches for ${label}. No changes saved; review existing records.`); return matches[0]; }
try {
 client=await pool.connect();
 await q('begin');
 await q('select pg_advisory_xact_lock(721061208)');
 const db=(await rows('select current_database() as name'))[0].name;
 console.log(`Database: ${db} | ${apply?'APPLY':'PREVIEW (will roll back)'} | ${demo?'DEMO assumptions enabled':'standard import'}`);
 const managers=await rows('select id,name from facility_managers where active=true order by created_at,id');
 const existingZones=await rows('select id,name,floor from office_zones order by floor,name,id');
 if(list){
   console.log('Active facility managers (choose your own authorized account):');
   console.table(managers);
   console.log('Office zones (choose the actual location of the equipment):');
   console.table(existingZones);
   console.log('Read-only listing. No records changed.');
   await q('rollback');
 } else {
 const manager=managerId ? managers.find(m=>String(m.id)===managerId) : managers.length===1 ? managers[0] : undefined;
 if(!manager){console.table(managers); throw new Error('Choose an active facility manager from the list using --manager-id=ID. Run with --list to see IDs.');}
 const actor=manager.id;
 console.log(`Import audit manager: ${manager.name} (${actor})`);
 const categoryIds={};
 for(const name of new Set(catalog.map(x=>x.category))){
   let row=one(await rows('select id from categories where lower(trim(name))=lower($1)',[name]),name);
   if(!row) row=await created('categories','category',(await rows('insert into categories(name) values($1) returning id',[name]))[0],actor);
   categoryIds[name]=row.id;
 }
 let zone;
 if(zoneId){
   zone=existingZones.find(z=>String(z.id)===zoneId);
   if(!zone){console.table(existingZones); throw new Error('Invalid office zone ID. Run with --list to see available zones.');}
 } else if(existingZones.length===1) zone=existingZones[0];
 else if(existingZones.length>1) {
   zone=one(existingZones.filter(z=>z.name==='Office workspace (import)' && z.floor==='Unspecified'),'import zone');
   if(!zone){console.table(existingZones); throw new Error('Multiple office zones exist. Choose the correct zone with --zone-id=ID before importing.');}
 } else zone=await created('zones','zone',(await rows("insert into office_zones(name,floor) values('Office workspace (import)','Unspecified') returning id,name,floor"))[0],actor);
 console.log(`Office zone: ${zone.floor} / ${zone.name}`);
 const empIds=[];
 for(const name of employees){
   const email=`${name.toLowerCase().replace(/\s+/g,'.')}@office.invalid`;
   let row=one(await rows('select id,name,email from employees where lower(trim(name))=lower($1) or lower(email)=lower($2)',[name,email]),name);
   if(row && row.name.trim().toLowerCase()!==name.toLowerCase()) throw new Error(`Email conflict: ${email}`);
   if(!row) row=await created('employees','employee',(await rows('insert into employees(name,email,department) values($1,$2,$3) returning id,name,email',[name,email,'Not provided']))[0],actor);
   empIds.push(row.id);
 }
 const occupied=new Set((await rows("select scene_slot from assets where zone_id=$1 and scene_slot is not null and status<>'retired'",[zone.id])).map(x=>x.scene_slot));
 const importAssetsByModel={};
 for(const item of catalog){
   let row=one(await rows('select id,sku,name,archived,quantity from inventory_items where lower(sku)=lower($1) or lower(trim(name))=lower($2)',[item.sku,item.name]),item.name);
   if(row?.archived) throw new Error(`Catalog item ${item.name} is archived. No changes saved.`);
   if(row && row.name.trim().toLowerCase()!==item.name.toLowerCase()) throw new Error(`SKU conflict: ${item.sku}`);
   if(!row) row=await created('catalogItems','item',(await rows('insert into inventory_items(sku,name,category_id,reorder_point,unit_cost) values($1,$2,$3,0,0) returning id,sku,name,quantity',[item.sku,item.name,categoryIds[item.category]]))[0],actor);
   if(item.model && item.count){
     const existing=await rows("select id,tag,zone_id,model,status from assets where item_id=$1 and status<>'retired' order by tag",[row.id]);
     const missing=Math.max(0,item.count-existing.length);
     let counter=1;
     for(let j=0;j<missing;j++){
       let tag;
       do{tag=`OFFICE-${item.prefix}-${String(counter++).padStart(3,'0')}`;}while((await rows('select id from assets where tag=$1',[tag])).length);
       const slot=item.model==='monitor' ? [1,2,3,4,5,6].find(n=>!occupied.has(n))??null : null;
       const asset=await created('assets','asset',(await rows("insert into assets(item_id,zone_id,tag,condition,status,model,scene_slot) values($1,$2,$3,'good','active',$4,$5) returning id,tag",[row.id,zone.id,tag,item.model,slot]))[0],actor);
       if(slot!==null){occupied.add(slot);stats.linkedSceneStations++;}
     }
     // Only importer-tagged, active assets in the chosen zone are eligible for demo allocations.
     importAssetsByModel[item.model]=await rows("select id,tag from assets where item_id=$1 and zone_id=$2 and model=$3 and status='active' and tag ~ $4 order by tag",[row.id,zone.id,item.model,`^OFFICE-${item.prefix}-[0-9]+$`]);
     notes.push(`${item.name}: existing ${existing.length}, new ${missing} (target ${item.count}).`);
   }
   if(demo && item.demoStock){
     // Never overwrite a stock balance or add stock again after any prior stock movement.
     const history=(await rows('select count(*)::int as n from stock_movements where item_id=$1',[row.id]))[0].n;
     if(Number(row.quantity)===0 && history===0){
       await q('update inventory_items set quantity=$2 where id=$1',[row.id,item.demoStock]);
       const movement=(await rows('insert into stock_movements(item_id,manager_id,quantity,reason,request_key) values($1,$2,$3,$4,$5) returning id',[row.id,actor,item.demoStock,'Demo opening stock based on 64-seat model',randomUUID()]))[0];
       await created('stockMovements','adjust',movement,actor);
     } else notes.push(`${item.name}: existing stock/history preserved.`);
   }
 }
 if(demo){
   // Allocate only importer-tagged assets that are available. Never reassign open allocations.
   for(const model of ['monitor','chair','laptop']){
     const items=importAssetsByModel[model]??[];
     for(let i=0;i<empIds.length;i++){
       const open=await rows("select al.id from asset_allocations al join assets a on a.id=al.asset_id where al.employee_id=$1 and al.returned_at is null and a.model=$2 limit 1",[empIds[i],model]);
       if(open.length) continue;
       let candidate;
       while(items.length){
         const next=items.shift();
         if(!(await rows('select id from asset_allocations where asset_id=$1 and returned_at is null limit 1',[next.id])).length){candidate=next;break;}
       }
       if(!candidate) break;
       const alloc=(await rows('insert into asset_allocations(asset_id,employee_id,manager_id,due_on) values($1,$2,$3,$4) returning id',[candidate.id,empIds[i],actor,due]))[0];
       await created('allocations','allocate',alloc,actor);
     }
   }
 }
 console.table(stats);
 notes.forEach(x=>console.log(x));
 console.log('New employee emails end in @office.invalid; departments are Not provided. New asset conditions are assumed good; cost/serial/warranty are not known.');
 await q(apply?'commit':'rollback');
 console.log(apply?'Import committed. Refresh the application.':'Preview complete: NO records saved. Repeat the same command with --apply to save this import.');
 }
} catch(err){
 if(client) await q('rollback').catch(()=>{});
 console.error('Import stopped; changes rolled back:',err.message);
 process.exitCode=1;
} finally {
 client?.release();
 await pool.end();
}
