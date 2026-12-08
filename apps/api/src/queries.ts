import { and, count, desc, eq, getTableColumns, ilike, isNull, or, sql } from 'drizzle-orm'
import { db } from '../../../packages/db/src/client'
import * as s from '../../../packages/db/src/schema'

const i = s.inventory, a = s.assets, m = s.maintenance, al = s.allocations

export async function inventoryList(search: string, offset = 0, filter = 'all') {
  const pattern = '%' + search.replace(/[\\%_]/g, '\\$&') + '%'
  return db.select({ ...getTableColumns(i), category: s.categories.name }).from(i)
    .innerJoin(s.categories, eq(i.categoryId, s.categories.id))
    .where(and(eq(i.archived, false), or(ilike(i.name, pattern), ilike(i.sku, pattern), sql`${i.id}::text ILIKE ${pattern}`),
      filter === 'low' ? sql`${i.quantity} <= ${i.reorderPoint}` :
        filter === 'out' ? eq(i.quantity, 0) : filter === 'available' ? sql`${i.quantity} > 0` : undefined))
    .orderBy(i.name, i.id).limit(50).offset(offset)
}

export async function summary() {
  const [[inventory], [asset], [service], category, purchases, [stock]] = await Promise.all([
    db.select({
      items: count(), units: sql<string>`coalesce(sum(${i.quantity}), 0)::text`,
      value: sql<string>`coalesce(sum(${i.quantity} * ${i.unitCost}), 0)::text`,
      low: sql<number>`count(*) filter (where ${i.quantity} <= ${i.reorderPoint})::int`,
    }).from(i).where(eq(i.archived, false)),
    db.select({
      assigned: sql<number>`count(*) filter (where ${al.id} is not null)::int`,
      available: sql<number>`count(*) filter (where ${al.id} is null and ${a.status} = 'active')::int`,
      total: count(),
    }).from(a).leftJoin(al, and(eq(al.assetId, a.id), isNull(al.returnedAt))).where(sql`${a.status} <> 'retired'`),
    db.select({ upcoming: count() }).from(m).where(and(isNull(m.completedAt), sql`${m.dueOn} <= current_date + 30`)),
    db.select({ name: s.categories.name, units: sql<string>`coalesce(sum(${i.quantity}), 0)::text`, value: sql<string>`coalesce(sum(${i.quantity} * ${i.unitCost}), 0)::text` })
      .from(s.categories).leftJoin(i, and(eq(i.categoryId, s.categories.id), eq(i.archived, false))).groupBy(s.categories.id).orderBy(s.categories.name),
    db.select({ currency: s.orders.currency, value: sql<string>`sum(${s.orderItems.quantity} * ${s.orderItems.price})::text` })
      .from(s.orders).innerJoin(s.orderItems, eq(s.orderItems.orderId, s.orders.id)).groupBy(s.orders.currency),
    db.select({
      inbound: sql<string>`coalesce(sum(${s.movements.quantity}) filter (where ${s.movements.quantity} > 0), 0)::text`,
      outbound: sql<string>`coalesce(-sum(${s.movements.quantity}) filter (where ${s.movements.quantity} < 0), 0)::text`,
    }).from(s.movements).where(sql`${s.movements.createdAt} >= now() - interval '30 days'`),
  ])
  return { inventory, asset, service, category, purchases, stock }
}

export function assetRows(offset = 0, zoneId?: string) {
  return db.select({
    ...getTableColumns(a),
    item: i.name,
    zone: s.zones.name,
    floor: s.zones.floor,
    assignedTo: s.employees.name,
    assignedEmployeeId: s.employees.id
  })
    .from(a)
    .innerJoin(i, eq(a.itemId, i.id))
    .leftJoin(s.zones, eq(a.zoneId, s.zones.id))
    .leftJoin(
      al,
      and(
        eq(al.assetId, a.id),
        isNull(al.returnedAt)
      )
    )
    .leftJoin(
      s.employees,
      eq(al.employeeId, s.employees.id)
    )
    .where(
      zoneId
        ? and(
            eq(a.zoneId, zoneId),
            sql`${a.status} <> 'retired'`
          )
        : undefined
    )
    .orderBy(a.tag)
    .limit(zoneId ? 5000 : 50)
    .offset(offset)
}

// Rank zones by physically mapped equipment, without moving any assets.
export function sceneZones() {
  const mapped = sql<number>`count(${a.id}) filter (where ${a.status} <> 'retired' and (${a.tag} ~* '^OFFICE-(CHR|MON|DSK|LTP|LKR)-[0-9]{3}$' or ${a.sceneSlot} is not null))::int`
  return db.select({ ...getTableColumns(s.zones), mappedAssets: mapped })
    .from(s.zones).leftJoin(a, eq(a.zoneId, s.zones.id))
    .groupBy(s.zones.id).orderBy(desc(mapped), s.zones.floor, s.zones.name)
}

export const lists = {
  categories: (offset: number) => db.select().from(s.categories).orderBy(s.categories.name).limit(50).offset(offset),
  zones: (offset: number) => db.select().from(s.zones).orderBy(s.zones.floor, s.zones.name).limit(50).offset(offset),
  assets: assetRows,
  employees: (offset: number) => db.select().from(s.employees).orderBy(s.employees.name, s.employees.id).limit(50).offset(offset),
  suppliers: (offset: number) => db.select().from(s.suppliers).orderBy(s.suppliers.name, s.suppliers.id).limit(50).offset(offset),
  stock: (offset: number) => db.select({ ...getTableColumns(s.movements), item: i.name }).from(s.movements)
    .innerJoin(i, eq(s.movements.itemId, i.id)).orderBy(desc(s.movements.createdAt), s.movements.id).limit(50).offset(offset),
  allocations: (offset: number) => db.select({ ...getTableColumns(al), asset: a.tag, employee: s.employees.name }).from(al)
    .innerJoin(a, eq(al.assetId, a.id)).innerJoin(s.employees, eq(al.employeeId, s.employees.id))
    .orderBy(desc(al.assignedAt), al.id).limit(50).offset(offset),
  purchases: (offset: number) => db.select({ ...getTableColumns(s.orders), supplier: s.suppliers.name }).from(s.orders)
    .innerJoin(s.suppliers, eq(s.orders.supplierId, s.suppliers.id)).orderBy(desc(s.orders.createdAt), s.orders.id).limit(50).offset(offset),
  maintenance: (offset: number) => db.select({ ...getTableColumns(m), asset: a.tag }).from(m)
    .innerJoin(a, eq(m.assetId, a.id)).orderBy(m.dueOn, m.id).limit(50).offset(offset),
  activity: (offset: number) => db.select({ ...getTableColumns(s.activity), manager: s.managers.name }).from(s.activity)
    .leftJoin(s.managers, eq(s.activity.managerId, s.managers.id)).orderBy(desc(s.activity.createdAt), s.activity.id).limit(50).offset(offset),
}

export async function purchaseDetails(id: string) {
  const [lines, invoices] = await Promise.all([
    db.select({ ...getTableColumns(s.orderItems), item: i.name }).from(s.orderItems)
      .innerJoin(i, eq(s.orderItems.itemId, i.id)).where(eq(s.orderItems.orderId, id)).orderBy(i.name),
    db.select().from(s.invoices).where(eq(s.invoices.orderId, id)).orderBy(s.invoices.issuedOn),
  ])
  return { lines, invoices }
}

export async function alerts() {
  const [low, warranty, service, unreturned] = await Promise.all([
    inventoryList('', 0, 'low'),
    db.select({ id: a.id, tag: a.tag, until: a.warrantyUntil }).from(a)
      .where(sql`${a.status} <> 'retired' and ${a.warrantyUntil} between current_date and current_date + 30`).limit(50),
    db.select({ id: m.id, title: m.title, due: m.dueOn }).from(m)
      .where(and(isNull(m.completedAt), sql`${m.dueOn} <= current_date + 30`)).limit(50),
    db.select({ id: al.id, tag: a.tag, due: al.dueOn }).from(al).innerJoin(a, eq(a.id, al.assetId))
      .where(and(isNull(al.returnedAt), sql`${al.dueOn} < current_date`)).limit(50),
  ])
  return { low, warranty, service, unreturned }
}
