import { and, eq, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db, type Transaction } from '../../../packages/db/src/client'
import * as s from '../../../packages/db/src/schema'

export class Conflict extends Error {}
const label = z.string().trim().min(1).max(160)
const optionalText = z.string().trim().max(2000)
const email = z.email().max(254).transform(value => value.toLowerCase())
const quantity = z.number().int().min(1).max(1_000_000)
const balance = z.number().int().min(0).max(1_000_000)
const amount = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/)
const id = z.uuid()
const date = z.iso.date()

type Context = { tx: Transaction; actor: string }
function command<T extends z.ZodType>(schema: T, run: (context: Context, input: z.output<T>) => Promise<{ id: string }>) {
  return { schema, run: (context: Context, input: unknown) => run(context, schema.parse(input)) }
}
const item = z.object({ name: label, sku: label, categoryId: id, reorderPoint: balance, unitCost: amount })
const asset = z.object({
  tag: label, itemId: id, zoneId: id.nullable(), serial: label.nullable(), warrantyUntil: date.nullable(),
  condition: z.enum(['excellent', 'good', 'fair', 'poor']), model: z.enum(['monitor', 'laptop', 'chair', 'desk', 'locker']),
  status: z.enum(['active', 'service', 'retired']),
  sceneSlot: z.number().int().min(1).max(6).nullable().default(null),
}).refine(value => !value.sceneSlot || value.zoneId, { path: ['zoneId'], message: 'Select an office zone before choosing a scene station.' })

async function lockedItem(tx: Transaction, itemId: string) {
  const [row] = await tx.select().from(s.inventory).where(eq(s.inventory.id, itemId)).for('update')
  if (!row || row.archived) throw new Conflict('Select an active inventory item.')
  return row
}

async function stock(
  { tx, actor }: Context,
  input: { itemId: string; quantity: number; reason: string; requestKey: string; orderItemId?: string },
) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${input.requestKey}, 0))`)
  const [previous] = await tx.select().from(s.movements).where(eq(s.movements.requestKey, input.requestKey))
  if (previous) {
    if (previous.managerId !== actor || previous.itemId !== input.itemId || previous.quantity !== input.quantity ||
        previous.reason !== input.reason || previous.orderItemId !== (input.orderItemId ?? null)) {
      throw new Conflict('This request key was already used for a different movement.')
    }
    return previous
  }
  const row = await lockedItem(tx, input.itemId)
  const next = row.quantity + input.quantity
  if (next < 0 || next > 1_000_000) throw new Conflict('The stock balance would fall outside the supported range.')
  await tx.update(s.inventory).set({ quantity: next }).where(eq(s.inventory.id, input.itemId))
  const [movement] = await tx.insert(s.movements).values({ ...input, managerId: actor }).returning()
  return movement
}

// Workstation bundles use numbered asset tags; the old six scene slots are not seat IDs.
const workstationLock = (tx: Transaction) => tx.execute(sql`select pg_advisory_xact_lock(721061208)`)
function workstationNumber(asset: { tag: string; model: string }) {
  const match = /^OFFICE-(CHR|LTP|LKR)-(\d{3})$/.exec(asset.tag)
  const model = match?.[1] === 'CHR' ? 'chair' : match?.[1] === 'LTP' ? 'laptop' : 'locker'
  return match && model === asset.model && Number(match[2]) >= 1 && Number(match[2]) <= 64 ? match[2] : undefined
}
async function matchingAsset(tx: Transaction, zoneId: string | null, model: 'chair' | 'laptop' | 'locker', number: string) {
  if (!zoneId) return undefined
  const prefix = model === 'chair' ? 'CHR' : model === 'laptop' ? 'LTP' : 'LKR'
  const [asset] = await tx.select().from(s.assets).where(and(eq(s.assets.zoneId, zoneId), eq(s.assets.model, model), eq(s.assets.tag, `OFFICE-${prefix}-${number}`))).for('update')
  return asset
}
async function openAllocation(tx: Transaction, assetId: string) {
  const [row] = await tx.select().from(s.allocations).where(and(eq(s.allocations.assetId, assetId), isNull(s.allocations.returnedAt))).for('update')
  return row
}
async function linkedAudit(tx: Transaction, actor: string, action: 'allocate' | 'return', entityId: string) {
  await tx.insert(s.activity).values({ managerId: actor, action, entityId })
}

export const commands = {
  category: command(z.object({ name: label }), async ({ tx }, value) => (await tx.insert(s.categories).values(value).returning())[0]),
  zone: command(z.object({ name: label, floor: label }), async ({ tx }, value) => (await tx.insert(s.zones).values(value).returning())[0]),
  item: command(item, async ({ tx }, value) => (await tx.insert(s.inventory).values(value).returning())[0]),
  'edit-item': command(item.extend({ id }), async ({ tx }, { id, ...value }) => {
    await lockedItem(tx, id)
    return (await tx.update(s.inventory).set(value).where(eq(s.inventory.id, id)).returning())[0]
  }),
  'archive-item': command(z.object({ id }), async ({ tx }, { id }) => {
    const row = await lockedItem(tx, id)
    const [existingAsset] = await tx.select({ id: s.assets.id }).from(s.assets).where(and(eq(s.assets.itemId, id), sql`${s.assets.status} <> 'retired'`)).limit(1)
    const [openLine] = await tx.select({ id: s.orderItems.id }).from(s.orderItems).where(and(eq(s.orderItems.itemId, id), sql`${s.orderItems.received} < ${s.orderItems.quantity}`)).limit(1)
    if (row.quantity || existingAsset || openLine) throw new Conflict('Clear the stock balance, active assets, and outstanding order lines before archiving.')
    await tx.update(s.inventory).set({ archived: true }).where(eq(s.inventory.id, id))
    return { id }
  }),
  asset: command(asset, async ({ tx }, value) => {
    await lockedItem(tx, value.itemId)
    return (await tx.insert(s.assets).values(value).returning())[0]
  }),
  'edit-asset': command(asset.extend({ id }), async ({ tx }, { id, ...value }) => {
    await lockedItem(tx, value.itemId)
    const [current] = await tx.select().from(s.assets).where(eq(s.assets.id, id)).for('update')
    if (!current) throw new Conflict('Asset no longer exists.')
    if (current.itemId !== value.itemId) throw new Conflict('The catalog item of an existing asset cannot be changed.')
    if (value.status === 'retired') {
      const [open] = await tx.select().from(s.allocations).where(and(eq(s.allocations.assetId, id), isNull(s.allocations.returnedAt))).limit(1)
      if (open) throw new Conflict('Return the asset before retiring it.')
    }
    return (await tx.update(s.assets).set(value).where(eq(s.assets.id, id)).returning())[0]
  }),
  employee: command(z.object({ name: label, email, department: label }), async ({ tx }, value) => (await tx.insert(s.employees).values(value).returning())[0]),
  supplier: command(z.object({ name: label, email, phone: label }), async ({ tx }, value) => (await tx.insert(s.suppliers).values(value).returning())[0]),
  'edit-supplier': command(z.object({ id, name: label, email, phone: label }), async ({ tx }, { id, ...value }) => {
    const [row] = await tx.update(s.suppliers).set(value).where(eq(s.suppliers.id, id)).returning()
    if (!row) throw new Conflict('Supplier no longer exists.')
    return row
  }),
  adjust: command(z.object({ itemId: id, quantity: z.number().int().min(-1_000_000).max(1_000_000).refine(value => value !== 0), reason: label, requestKey: id }), stock),
  allocate: command(z.object({ assetId: id, employeeId: id, dueOn: date }), async ({ tx, actor }, value) => {
    await workstationLock(tx)
    const [asset] = await tx.select().from(s.assets).where(eq(s.assets.id, value.assetId)).for('update')
    if (asset?.status !== 'active') throw new Conflict('Only active assets can be assigned.')
    if (await openAllocation(tx, asset.id)) throw new Conflict('This asset is already assigned.')
    const number = workstationNumber(asset)
    if (number && asset.model !== 'chair') {
      const chair = await matchingAsset(tx, asset.zoneId, 'chair', number)
      const assigned = chair && await openAllocation(tx, chair.id)
      if (assigned && assigned.employeeId !== value.employeeId) throw new Conflict('This workstation is occupied by another employee.')
    }
    const linked: string[] = []
    if (number && asset.model === 'chair') {
      for (const kind of ['laptop','locker'] as const) {
        const equipment = await matchingAsset(tx, asset.zoneId, kind, number)
        if (!equipment || equipment.status !== 'active') throw new Conflict(`Matching ${kind} for seat ${number} is missing or unavailable. Run the workstation repair importer first.`)
        const existing = await openAllocation(tx, equipment.id)
        if (existing && existing.employeeId !== value.employeeId) throw new Conflict(`${equipment.tag} is assigned to another employee. No assets were assigned.`)
        if (!existing) linked.push(equipment.id)
      }
    }
    const [row] = await tx.insert(s.allocations).values({ ...value, managerId: actor }).returning()
    for (const assetId of linked) {
      const [extra] = await tx.insert(s.allocations).values({ ...value, assetId, managerId: actor }).returning()
      await linkedAudit(tx, actor, 'allocate', extra.id)
    }
    return row
  }),
  return: command(z.object({ id }), async ({ tx, actor }, { id }) => {
    await workstationLock(tx)
    const [current] = await tx.select().from(s.allocations).where(and(eq(s.allocations.id, id), isNull(s.allocations.returnedAt))).for('update')
    if (!current) throw new Conflict('This allocation is already closed or missing.')
    const [asset] = await tx.select().from(s.assets).where(eq(s.assets.id, current.assetId)).for('update')
    const number = asset && workstationNumber(asset)
    if (number && asset.model !== 'chair') {
      const chair = await matchingAsset(tx, asset.zoneId, 'chair', number)
      const assigned = chair && await openAllocation(tx, chair.id)
      if (assigned?.employeeId === current.employeeId) throw new Conflict('Return the assigned chair to return its linked equipment.')
    }
    const now = new Date()
    const [row] = await tx.update(s.allocations).set({ returnedAt: now }).where(eq(s.allocations.id, id)).returning()
    if (number && asset.model === 'chair') {
      for (const kind of ['laptop','locker'] as const) {
        const equipment = await matchingAsset(tx, asset.zoneId, kind, number)
        const assigned = equipment && await openAllocation(tx, equipment.id)
        if (assigned?.employeeId === current.employeeId) {
          await tx.update(s.allocations).set({ returnedAt: now }).where(eq(s.allocations.id, assigned.id))
          await linkedAudit(tx, actor, 'return', assigned.id)
        }
      }
    }
    return row
  }),
  order: command(z.object({
    number: label, supplierId: id, currency: z.string().regex(/^[A-Z]{3}$/),
    lines: z.array(z.object({ itemId: id, quantity, price: amount })).min(1).max(100),
  }), async ({ tx, actor }, { lines, ...value }) => {
    for (const itemId of [...new Set(lines.map(line => line.itemId))].sort()) await lockedItem(tx, itemId)
    const [order] = await tx.insert(s.orders).values({ ...value, managerId: actor }).returning()
    await tx.insert(s.orderItems).values(lines.map(line => ({ ...line, orderId: order.id })))
    return order
  }),
  receive: command(z.object({ lineId: id, quantity, requestKey: id }), async (context, value) => {
    const { tx } = context
    const [line] = await tx.select().from(s.orderItems).where(eq(s.orderItems.id, value.lineId))
    if (!line) throw new Conflict('Purchase order line no longer exists.')
    const [order] = await tx.select().from(s.orders).where(eq(s.orders.id, line.orderId)).for('update')
    const [current] = await tx.select().from(s.orderItems).where(eq(s.orderItems.id, line.id))
    const [existing] = await tx.select().from(s.movements).where(eq(s.movements.requestKey, value.requestKey))
    const change = { itemId: line.itemId, quantity: value.quantity, reason: 'Received ' + order.number, requestKey: value.requestKey, orderItemId: line.id }
    if (existing) return stock(context, change)
    if (current.received + value.quantity > current.quantity) throw new Conflict('Receipt exceeds the outstanding quantity.')
    const movement = await stock(context, change)
    await tx.update(s.orderItems).set({ received: current.received + value.quantity }).where(eq(s.orderItems.id, line.id))
    const lines = await tx.select().from(s.orderItems).where(eq(s.orderItems.orderId, order.id))
    await tx.update(s.orders).set({ status: lines.every(row => row.received === row.quantity) ? 'received' : 'partial' }).where(eq(s.orders.id, order.id))
    return movement
  }),
  invoice: command(z.object({ orderId: id, reference: label, issuedOn: date, amount, status: z.enum(['paid', 'unpaid']) }),
    async ({ tx }, value) => (await tx.insert(s.invoices).values(value).returning())[0]),
  maintenance: command(z.object({ assetId: id, title: label, dueOn: date, notes: optionalText }),
    async ({ tx }, value) => (await tx.insert(s.maintenance).values(value).returning())[0]),
  'complete-maintenance': command(z.object({ id, cost: amount }), async ({ tx }, { id, cost }) => {
    const [row] = await tx.update(s.maintenance).set({ cost, completedAt: new Date() })
      .where(and(eq(s.maintenance.id, id), isNull(s.maintenance.completedAt))).returning()
    if (!row) throw new Conflict('This maintenance record is already closed or missing.')
    return row
  }),
  profile: command(z.object({ name: label }), async ({ tx, actor }, value) =>
    (await tx.update(s.managers).set(value).where(eq(s.managers.id, actor)).returning({ id: s.managers.id }))[0]),
  'read-notification': command(z.object({ id }), async ({ tx, actor }, { id }) => {
    const [row] = await tx.update(s.notifications).set({ readAt: new Date() })
      .where(and(eq(s.notifications.id, id), eq(s.notifications.managerId, actor))).returning()
    if (!row) throw new Conflict('Notification is unavailable.')
    return row
  }),
}

export type Action = keyof typeof commands
export async function execute(tx: Transaction, action: Action, actor: string, input: unknown, requestId?: string) {
  const result = await commands[action].run({ tx, actor }, input)
  const [previous] = action === 'adjust' || action === 'receive' ? await tx.select({ id: s.activity.id }).from(s.activity)
    .where(and(eq(s.activity.action, action), eq(s.activity.entityId, result.id))).limit(1) : []
  if (!previous) await tx.insert(s.activity).values({ managerId: actor, action, entityId: result.id, requestId })
  return { id: result.id }
}

export function perform(action: Action, actor: string, input: unknown, requestId: string) {
  return db.transaction(tx => execute(tx, action, actor, input, requestId))
}
