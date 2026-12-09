import { connectionOptions } from './packages/db/src/connection.mjs';
// Run from office-inventory-source. Preview by default. No schema or source changes.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
const args = process.argv.slice(2);
const managerArgs = args.filter(a => a.startsWith('--manager-id='));
const apply = args.includes('--apply');
const manager = managerArgs[0]?.slice(13);
if (managerArgs.length !== 1 || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(manager || '') || args.some(a => a !== '--apply' && !a.startsWith('--manager-id='))) {
  console.error('Usage: node --env-file=.env seed-office-demo.mjs --manager-id=YOUR_UUID [--apply]'); process.exit(1);
}
const manifest = resolve('package.json');
if (!existsSync(manifest) || JSON.parse(readFileSync(manifest,'utf8')).name !== 'office-inventory-management' || !existsSync(resolve('apps/api/src/server.ts'))) { console.error('Run from your office-inventory-source project root.'); process.exit(1); }
if (!process.env.DATABASE_URL) { console.error('DATABASE_URL missing. Use --env-file=.env.'); process.exit(1); }
let pg; try { pg = createRequire(manifest)('pg'); } catch { console.error('Cannot find pg in the project. Run from the existing project with installed dependencies.'); process.exit(1); }
const pool = new pg.Pool(connectionOptions(process.env.DATABASE_URL));
let client;
const stats = {};
const q = (sql, vals=[]) => client.query(sql, vals);
const one = async (sql, vals=[]) => (await q(sql,vals)).rows[0];
const audit = async (action,id) => { await q('INSERT INTO activity_logs(manager_id,action,entity_id,request_id) VALUES($1,$2,$3,$4)',[manager,action,id,randomUUID()]); stats.activity=(stats.activity||0)+1; };
const add = async (label, action, sql, vals=[]) => { const row = await one(sql,vals); if (!row?.id) throw Error('Missing inserted ID: '+label); stats[label]=(stats[label]||0)+1; if(action) await audit(action,row.id); return row.id; };
const marker='demo-workflows-v1';
try {
 client=await pool.connect(); await q('BEGIN ISOLATION LEVEL SERIALIZABLE'); await q('SELECT pg_advisory_xact_lock(721061209)');
 const actor=await one('SELECT id,name FROM facility_managers WHERE id=$1 AND active=true',[manager]); if(!actor) throw Error('Selected active Facility Manager not found.');
 const info=await one("SELECT current_database() AS db, current_date::text AS today, (current_date+14)::text AS future, (current_date-3)::text AS overdue, (current_date+7)::text AS warranty, (current_date+30)::text AS due");
 console.log(`Database: ${info.db} | Manager: ${actor.name} | ${apply?'APPLY':'PREVIEW (rollback)'}`);
 const prior=await one('SELECT id FROM activity_logs WHERE action=$1 LIMIT 1',[marker]);
 if(prior){ await q('ROLLBACK'); console.log('Demo batch already installed. Nothing changed. Existing demo records are not recreated or reset.'); }
 else {
 // Fail on collisions, rather than claiming pre-existing demo data or overwriting it.
 const collisions=await one(`SELECT (EXISTS(SELECT 1 FROM categories WHERE name IN ('Demo - Stationery','Demo - IT equipment','Demo - Furniture')) OR EXISTS(SELECT 1 FROM office_zones WHERE name='Demo training area' AND floor='Demo floor') OR EXISTS(SELECT 1 FROM inventory_items WHERE sku LIKE 'DEMO-WF-%') OR EXISTS(SELECT 1 FROM assets WHERE tag LIKE 'DEMO-WF-%') OR EXISTS(SELECT 1 FROM employees WHERE email LIKE 'workflow-demo-%@example.invalid') OR EXISTS(SELECT 1 FROM suppliers WHERE email LIKE 'workflow-demo-%@example.invalid') OR EXISTS(SELECT 1 FROM purchase_orders WHERE number LIKE 'DEMO-WF-%')) AS found`);
 if(collisions.found) throw Error('Reserved demo names already exist without a batch marker. Nothing changed; inspect existing demo records first.');
 const zone=await add('zones','zone',"INSERT INTO office_zones(name,floor) VALUES('Demo training area','Demo floor') RETURNING id");
 const cats={}; for(const [key,name] of Object.entries({stationery:'Demo - Stationery',it:'Demo - IT equipment',furniture:'Demo - Furniture'})) cats[key]=await add('categories','category','INSERT INTO categories(name) VALUES($1) RETURNING id',[name]);
 const items={}; for(const [key,name,cat,reorder,cost] of [
  ['PAPER','Demo A4 Paper (ream)','stationery',10,'250'],['PEN','Demo Ballpoint Pens','stationery',20,'10'],['TONER','Demo Printer Toner','it',5,'1800'],['MON','Demo Computer Monitor','it',0,'9500'],['LTP','Demo Laptop','it',0,'45000'],['CHR','Demo Office Chair','furniture',0,'4500']]){
  items[key]=await add('catalog','item','INSERT INTO inventory_items(sku,name,category_id,reorder_point,unit_cost) VALUES($1,$2,$3,$4,$5) RETURNING id',['DEMO-WF-'+key,name,cats[cat],reorder,cost]);
 }
 const emp={}; for(const [key,name,dept] of [['A','Demo Employee A','Administration'],['B','Demo Employee B','IT Support']]) emp[key]=await add('employees','employee','INSERT INTO employees(name,email,department) VALUES($1,$2,$3) RETURNING id',[name,`workflow-demo-${key.toLowerCase()}@example.invalid`,dept]);
 const sup={}; for(const [key,name] of [['S','Demo Stationery Supplier'],['I','Demo IT & Furniture Supplier']]) sup[key]=await add('suppliers','supplier','INSERT INTO suppliers(name,email,phone) VALUES($1,$2,$3) RETURNING id',[name,`workflow-demo-supplier-${key.toLowerCase()}@example.invalid`,'DEMO ONLY - no phone']);
 const assets={}; for(const [tag,item,model,condition,status,warranty] of [
  ['MON-001','MON','monitor','good','active',info.warranty],['MON-002','MON','monitor','fair','service',null],['LTP-001','LTP','laptop','excellent','active',null],['LTP-002','LTP','laptop','good','active',null],['CHR-001','CHR','chair','good','active',null],['CHR-002','CHR','chair','good','active',null]]){
   assets[tag]=await add('assets','asset','INSERT INTO assets(item_id,zone_id,tag,serial,condition,status,model,warranty_until,scene_slot) VALUES($1,$2,$3,$4,$5,$6,$7,$8,NULL) RETURNING id',[items[item],zone,'DEMO-WF-'+tag,'DEMO-WF-SERIAL-'+tag,condition,status,model,warranty]);
 }
 // Only update balances belonging to rows inserted by this transaction.
 const newItems=new Set(Object.values(items));
 async function move(item,qty,reason,line=null){ const itemId=items[item]; if(!newItems.has(itemId)) throw Error('Refusing to alter existing item'); const updated=await one('UPDATE inventory_items SET quantity=quantity+$2 WHERE id=$1 AND quantity+$2 BETWEEN 0 AND 1000000 RETURNING id',[itemId,qty]); if(!updated) throw Error('Invalid stock balance'); return add('stock movements',line?'receive':'adjust','INSERT INTO stock_movements(item_id,manager_id,order_item_id,quantity,reason,request_key) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',[itemId,manager,line,qty,reason,randomUUID()]); }
 await move('PAPER',20,'Demo opening stock'); await move('PAPER',-17,'Demo issue to administration'); await move('PEN',100,'Demo opening stock'); await move('PEN',-15,'Demo issue to training'); await move('TONER',2,'Demo opening stock');
 async function purchase(num,supplier,status,item,qty,price,received,invoice){
  const number='DEMO-WF-PO-'+num; const order=await add('purchase orders','order','INSERT INTO purchase_orders(number,supplier_id,manager_id,currency,status) VALUES($1,$2,$3,$4,$5) RETURNING id',[number,sup[supplier],manager,'INR',status]);
  const line=await add('order lines',null,'INSERT INTO purchase_order_items(order_id,item_id,quantity,received,price) VALUES($1,$2,$3,$4,$5) RETURNING id',[order,items[item],qty,received,price]);
  if(received) await move(item,received,'Received '+number,line);
  if(invoice) await add('invoices','invoice','INSERT INTO purchase_invoices(order_id,reference,issued_on,amount,status) VALUES($1,$2,$3,$4,$5) RETURNING id',[order,'DEMO-WF-INV-'+num,info.today,String(received*Number(price)),invoice]);
 }
 await purchase('001','S','open','PAPER',30,'250',0,null);
 await purchase('002','I','partial','TONER',10,'1800',3,'unpaid');
 await purchase('003','S','received','PEN',50,'10',50,'paid');
 // One overdue active allocation, one returned allocation, and available assets for live demonstration.
 await add('allocations','allocate','INSERT INTO asset_allocations(asset_id,employee_id,manager_id,due_on,created_at) VALUES($1,$2,$3,$4,now()-interval \'10 days\') RETURNING id',[assets['LTP-001'],emp.A,manager,info.overdue]);
 const returned=await add('allocations','allocate',"INSERT INTO asset_allocations(asset_id,employee_id,manager_id,due_on,created_at,returned_at) VALUES($1,$2,$3,$4,now()-interval '10 days',now()-interval '1 day') RETURNING id",[assets['CHR-001'],emp.B,manager,info.due]); await audit('return',returned);
 await add('maintenance','maintenance','INSERT INTO maintenance_records(asset_id,title,due_on,notes) VALUES($1,$2,$3,$4) RETURNING id',[assets['MON-002'],'Demo - Monitor display inspection',info.future,'Sample pending maintenance; inspect display and cables.']);
 const done=await add('maintenance','maintenance',"INSERT INTO maintenance_records(asset_id,title,due_on,notes,cost,completed_at) VALUES($1,$2,$3,$4,$5,now()-interval '1 day') RETURNING id",[assets['CHR-001'],'Demo - Chair wheel replacement',info.overdue,'Sample completed maintenance.','350']); await audit('complete-maintenance',done);
 // Use the application's actual alert criteria, limited to our new records and chosen manager.
 const notifs=await q(`INSERT INTO notifications(manager_id,key,type,message)
 SELECT $1,alert.key,alert.type,alert.message FROM (
 SELECT 'stock:'||id||':'||current_date AS key,'stock' AS type,name||' is at or below its reorder point.' AS message FROM inventory_items WHERE id=ANY($2::uuid[]) AND archived=false AND quantity<=reorder_point
 UNION ALL SELECT 'warranty:'||id||':'||warranty_until,'warranty',tag||' warranty expires on '||warranty_until FROM assets WHERE id=ANY($3::uuid[]) AND status<>'retired' AND warranty_until BETWEEN current_date AND current_date+30
 UNION ALL SELECT 'maintenance:'||id||':'||due_on,'maintenance',title||' is due on '||due_on FROM maintenance_records WHERE asset_id=ANY($3::uuid[]) AND completed_at IS NULL AND due_on<=current_date+30
 UNION ALL SELECT 'return:'||al.id||':'||al.due_on,'allocation',a.tag||' was due to return on '||al.due_on FROM asset_allocations al JOIN assets a ON a.id=al.asset_id WHERE a.id=ANY($3::uuid[]) AND returned_at IS NULL AND due_on<current_date
 ) alert ON CONFLICT(manager_id,key) DO NOTHING`,[manager,Object.values(items),Object.values(assets)]); stats.notifications=notifs.rowCount;
 await audit(marker,zone);
 console.table(stats);
 console.table((await q('SELECT sku,name,quantity,reorder_point FROM inventory_items WHERE id=ANY($1::uuid[]) ORDER BY sku',[Object.values(items)])).rows);
 console.log('Purchase orders: 001 open, 002 partial (3/10), 003 received (50/50). Invoices: 002 unpaid, 003 paid.');
 console.log('Allocation: DEMO-WF-LTP-001 active overdue; DEMO-WF-CHR-001 returned; DEMO-WF-CHR-002 available.');
 await q(apply?'COMMIT':'ROLLBACK');
 console.log(apply?'Demo records committed. Refresh your website.':'Preview complete. NO records saved. Add --apply to commit.');
 }
} catch(e){ if(client) await q('ROLLBACK').catch(()=>{}); console.error('Import stopped; no transaction changes saved:',e.message); process.exitCode=1; }
finally {client?.release(); await pool.end();}

