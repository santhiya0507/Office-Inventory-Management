import { connectionOptions } from './packages/db/src/connection.mjs';
// Allocation-only migration. Run from project root with node --env-file=.env.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const names=['Lavanya','Hari Priya','Naveen','Mathew Fedrick','Bhavani','Hari Dharsan','Abinaya','Karthikeyan','Santhiya','Abdul Rahim','Mathiyazhagan'];
const prefixes={CHR:'chair',LTP:'laptop',LKR:'locker',MON:'monitor'};
const tag=(p,id)=>`OFFICE-${p}-${String(id).padStart(3,'0')}`;
const norm=s=>String(s).trim().toLowerCase().replace(/\s+/g,' ');
const assert=(ok,msg)=>{if(!ok)throw new Error(msg)};
const one=(a,msg)=>{assert(a.length===1,`${msg}: expected one, found ${a.length}`);return a[0]};
export function readSeats(source){
 const m=source.match(/const physicalSeats: Seat\[\] = \[([\s\S]*?)\n\]/);assert(m,'Unknown workstation layout; refusing to guess coordinates.');
 const raw=JSON.parse('['+m[1].trim().replace(/,\s*$/,'')+']');
 assert(raw.length===64&&new Set(raw.map(s=>s.id)).size===64,'Expected 64 unique physical seats.');
 assert(/\.sort\(\(a, b\) => a\.bench - b\.bench \|\| a\.direction - b\.direction \|\| a\.chair\[0\] - b\.chair\[0\]\)/.test(source),'Unknown seat sorting. No changes made.');
 const reversed=source.includes('VENUS_REVERSE_5_10');
 const mapLine=source.match(/\.map\(\(seat, index\) => \(\{ \.\.\.seat, id: (.*?), legacySlot:/)?.[1];
 assert(mapLine===(reversed?'/* VENUS_REVERSE_5_10 */ index + 1 >= 5 && index + 1 <= 10 ? 15 - (index + 1) : index + 1':'index + 1'),'Unknown seat ID mapping; refusing to change allocations.');
 const seats=raw.sort((a,b)=>a.bench-b.bench||a.direction-b.direction||a.chair[0]-b.chair[0]).map((s,i)=>({...s,id:reversed&&i+1>=5&&i+1<=10?15-(i+1):i+1}));
 for(let b=1;b<=8;b++)for(const d of [-1,1])assert(seats.filter(s=>s.bench===b&&s.direction===d).length===4,'Unexpected bench layout.');
 return seats;
}
export function planSeats(seats,current,opts={}){
 const byId=new Map(seats.map(s=>[s.id,s]));
 const opposite=s=>one(seats.filter(t=>t.bench===s.bench&&t.direction===-s.direction&&Math.abs(t.chair[0]-s.chair[0])<.01),'Opposite chair for '+s.id);
 const anchors=names.slice(0,4).map(n=>{const s=byId.get(current.get(n));assert(s,`${n} must already have a numbered chair allocation.`);return s});
 assert(anchors.every(s=>s.bench===anchors[0].bench&&s.direction===anchors[0].direction),'Lavanya, Hari Priya, Naveen and Mathew Fedrick are not on the same bench side. Current anchors: '+names.slice(0,4).map((n,i)=>n+'='+anchors[i].id+' (bench '+anchors[i].bench+')').join(', ')+'. No changes made.');
 assert(new Set(anchors.map(s=>s.id)).size===4,'Anchor seats overlap.');
 const desired=new Map(names.slice(0,4).map((n,i)=>[n,anchors[i]]));
 names.slice(4,8).forEach((n,i)=>desired.set(n,opposite(anchors[i])));
 const lav=anchors[0], benches=[...new Set(seats.map(s=>s.bench))].filter(b=>b!==lav.bench).map(b=>{const r=seats.filter(s=>s.bench===b);return {b,x:r.reduce((n,s)=>n+s.chair[0],0)/8,z:r.reduce((n,s)=>n+s.chair[2],0)/8}});
 const main=seats.filter(s=>s.bench===lav.bench); const cx=main.reduce((n,s)=>n+s.chair[0],0)/8,cz=main.reduce((n,s)=>n+s.chair[2],0)/8;
 // +X is right on the top-down floor plan; same Z row within model tolerance.
 const right=benches.filter(b=>b.x>cx+.5&&Math.abs(b.z-cz)<.5).sort((a,b)=>a.x-b.x);
 const b=opts.rightBench===undefined?right[0]:benches.find(b=>b.b===opts.rightBench);
 assert(b,'No adjacent +X bench at Lavanya’s row. Use --right-bench=N after reviewing bench coordinates.');
 const row=seats.filter(s=>s.bench===b.b&&s.direction===lav.direction).sort((a,b)=>a.chair[0]-b.chair[0]);
 // First chair nearest Lavanya's bench, unless explicitly requesting the far end.
 const first=opts.first==='far'?row[3]:row[0]; const abd=opposite(first);const next=opposite(opts.first==='far'?row[2]:row[1]);
 desired.set('Santhiya',first);desired.set('Abdul Rahim',abd);desired.set('Mathiyazhagan',next);
 assert(new Set([...desired.values()].map(s=>s.id)).size===names.length,'Destination seats overlap.');return desired;
}
async function main(){
 const args=process.argv.slice(2), option=k=>args.find(x=>x.startsWith(k+'='))?.slice(k.length+1), apply=args.includes('--apply');
 const root=process.cwd(), manager=option('--manager-id'), due=option('--due')??'2027-12-06';
 assert(manager,'Provide your authorized --manager-id.');assert(process.env.DATABASE_URL,'DATABASE_URL missing. Use node --env-file=.env.');
 assert(/^\d{4}-\d{2}-\d{2}$/.test(due)&&Number.isFinite(Date.parse(due))&&new Date(due).toISOString().slice(0,10)===due,'Invalid --due date.');
 const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));assert(pkg.name==='office-inventory-management','Wrong project directory.');
 const seats=readSeats(fs.readFileSync(path.join(root,'apps/web/src/workstations.ts'),'utf8'));
 const scene=fs.readFileSync(path.join(root,'apps/web/src/scene.tsx'),'utf8');assert(scene.includes('showSeatNumbers={false}')&&scene.includes('occupant(assets, seat)'),'Expected working hover scene with hidden seat labels.');
 const require=createRequire(path.join(root,'package.json')); const {Pool}=require('pg');const pool=new Pool(connectionOptions(process.env.DATABASE_URL));let client,committed=false;
 try{
 client=await pool.connect();const q=(s,p=[])=>client.query(s,p);const rows=async(s,p=[])=>(await q(s,p)).rows;
 await q('begin');await q("set local lock_timeout='5s'");await q('lock table public.office_zones, public.employees, public.assets, public.asset_allocations in share row exclusive mode');
 const db=(await rows('select current_database() as name'))[0].name;assert(db==='office_inventory_management','Unexpected database '+db);
 const actor=one(await rows('select id,name from public.facility_managers where id=$1 and active=true',[manager]),'Authorized active manager');
 const zones=await rows('select id,name,floor from public.office_zones');const venus=one(zones.filter(z=>norm(z.name)==='venus'&&norm(z.floor)==='3rd floor'),'Venus on 3rd Floor');
 const imported=zones.filter(z=>norm(z.name)==='office workspace (import)'&&norm(z.floor)==='unspecified');assert(imported.length<=1,'Duplicate import zones.');
 const empRows=await rows('select id,name from public.employees');const emps=new Map(names.map(n=>[n,one(empRows.filter(e=>norm(e.name)===norm(n)),n)]));const namedIds=new Set([...emps.values()].map(e=>e.id));
 const all=await rows('select id,tag,model,status,zone_id,scene_slot from public.assets');
 const numbered=all.filter(a=>/^OFFICE-(CHR|LTP|LKR|MON|DSK)-\d{3}$/i.test(a.tag));
 const scoped=numbered.filter(a=>a.zone_id===venus.id||imported[0]&&a.zone_id===imported[0].id);
 const moving=scoped.filter(a=>a.zone_id!==venus.id);
 if(moving.length&&!args.includes('--move-import'))throw new Error(`${moving.length} numbered assets are still in the import zone. Add --move-import to BOTH preview and apply to transfer these assets into Venus without changing unrelated demo assets.`);
 const assets=new Map();for(const a of scoped){const t=a.tag.toUpperCase();assert(!assets.has(t),'Duplicate tag '+t);assets.set(t,a)}
 const open=await rows(`select al.id,al.asset_id,al.employee_id,al.due_on::text as due_on,a.tag,a.zone_id,a.model,e.name from public.asset_allocations al join public.assets a on a.id=al.asset_id join public.employees e on e.id=al.employee_id where al.returned_at is null`);
 const occupied=new Map(open.map(a=>[a.asset_id,a]));assert(occupied.size===open.length,'Duplicate open allocations.');
 const current=new Map(), oldChairs=new Map();for(const [n,e] of emps){
 const chairs=open.filter(a=>a.employee_id===e.id&&a.model==='chair');assert(chairs.length<=1,n+' has multiple open chair allocations.');
 if(chairs.length){const c=chairs[0];assert(/^OFFICE-CHR-\d{3}$/i.test(c.tag)&&assets.has(c.tag.toUpperCase()),n+' has an unmapped or other-zone chair: '+c.tag);current.set(n,Number(c.tag.slice(-3)));oldChairs.set(n,c);}
 }
 const rightBench=option('--right-bench'); const first=option('--first');assert(first===undefined||['near','far'].includes(first),'--first must be near or far.');
 const desired=planSeats(seats,current,{rightBench:rightBench===undefined?undefined:Number(rightBench),first});
 const releaseCandidates=new Map(), targets=new Map();
 const getAsset=(p,n)=>{const a=assets.get(tag(p,n));assert(a&&a.model===prefixes[p]&&a.status==='active','Missing active equipment '+tag(p,n));return a};
 // Collect only linked allocations actually owned by these employees at their previous numbered seat.
 for(const [n,e] of emps){const old=current.get(n);if(old===undefined)continue;for(const p of Object.keys(prefixes)){const a=assets.get(tag(p,old));const al=a&&occupied.get(a.id);if(al?.employee_id===e.id)releaseCandidates.set(a.id,al);}}
 for(const [n,s] of desired){const e=emps.get(n),old=current.get(n),chair=oldChairs.get(n);const oldAlloc=p=>old===undefined?undefined:releaseCandidates.get(assets.get(tag(p,old))?.id);
 for(const p of ['CHR','LTP','LKR','MON']){const a=getAsset(p,s.id),al=occupied.get(a.id),prev=oldAlloc(p);
  // Monitor is a real allocation only if already directly assigned to this employee at either seat.
  const must=p!=='MON'||!!prev||al?.employee_id===e.id;
  if(al&&al.employee_id!==e.id){assert(namedIds.has(al.employee_id)&&releaseCandidates.has(a.id),`${a.tag} belongs to ${al.name}; refusing to overwrite an unrelated allocation.`);}
  if(must){assert(!targets.has(a.id),'Destination overlap '+a.tag);targets.set(a.id,{a,e,n,due:al?.employee_id===e.id?al.due_on:prev?.due_on??chair?.due_on??due});}
 }
 }
 // All old linked items not retained at the exact same asset/owner are returned. No unrelated records touched.
 const close=[...releaseCandidates.values()].filter(al=>targets.get(al.asset_id)?.e.id!==al.employee_id);
 const closing=new Set(close.map(a=>a.asset_id));
 const insert=[...targets.values()].filter(t=>occupied.get(t.a.id)?.employee_id!==t.e.id);
 for(const t of insert){const old=occupied.get(t.a.id);assert(!old||closing.has(t.a.id),'Unexpected open allocation on '+t.a.tag);}
 const slots=new Set(all.filter(a=>a.zone_id===venus.id&&a.status!=='retired'&&a.scene_slot!==null).map(a=>a.scene_slot));const clear=[];
 for(const a of moving){if(a.scene_slot===null||a.status==='retired')continue;if(slots.has(a.scene_slot))clear.push(a.id);else slots.add(a.scene_slot);}
 console.log(`Database: ${db} | Manager: ${actor.name} | ${apply?'APPLY':'PREVIEW — no writes'}`);console.log('Target: 3rd Floor / Venus; right-side convention: +X on plan, first chair nearest Lavanya unless --first=far.');
 console.table([...desired].map(([employee,s])=>({employee,old:current.has(employee)?tag('CHR',current.get(employee)):'none',new:tag('CHR',s.id),bench:s.bench,side:s.direction,x:s.chair[0],z:s.chair[2],laptop:tag('LTP',s.id),locker:tag('LKR',s.id)})));
 console.log(`Close ${close.length} existing allocations, create ${insert.length}, transfer ${moving.length} numbered assets to Venus, clear ${clear.length} conflicting legacy scene slots. Other records unchanged.`);
 if(!apply){await q('rollback');console.log('Preview complete. No records changed. Check the table before using --apply.');return;}
 for(const a of close){const r=await q('update public.asset_allocations set returned_at=now() where id=$1 and returned_at is null',[a.id]);assert(r.rowCount===1,'Allocation changed concurrently.');await q('insert into public.activity_logs(manager_id,action,entity_id) values($1,$2,$3)',[actor.id,'return',a.id]);}
 for(const id of clear)await q('update public.assets set scene_slot=null where id=$1',[id]);for(const a of moving)await q('update public.assets set zone_id=$1 where id=$2',[venus.id,a.id]);
 for(const t of insert){const r=await rows('insert into public.asset_allocations(asset_id,employee_id,manager_id,due_on) values($1,$2,$3,$4) returning id',[t.a.id,t.e.id,actor.id,t.due]);await q('insert into public.activity_logs(manager_id,action,entity_id) values($1,$2,$3)',[actor.id,'allocate',r[0].id]);}
 const verify=await rows('select al.asset_id,al.employee_id,a.zone_id from public.asset_allocations al join public.assets a on a.id=al.asset_id where al.returned_at is null');const v=new Map(verify.map(a=>[a.asset_id,a]));
 for(const t of targets.values())assert(v.get(t.a.id)?.employee_id===t.e.id&&v.get(t.a.id)?.zone_id===venus.id,'Verification failed for '+t.a.tag);
 for(const al of open.filter(a=>!closing.has(a.asset_id)))assert(v.get(al.asset_id)?.employee_id===al.employee_id,'Unrelated allocation changed: '+al.tag);
 await q('commit');committed=true;console.log('Committed and verified. Refresh the dashboard and select 3rd Floor / Venus. No application source files or GLB changed.');
 }catch(e){if(client&&!committed)await client.query('rollback').catch(()=>{});throw e;}finally{client?.release();await pool.end();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error('Stopped; transaction not committed:',e.message);process.exitCode=1});
