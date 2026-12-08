import { sql } from 'drizzle-orm'
import { boolean, check, date, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

const id = () => uuid('id').defaultRandom().primaryKey()
const created = () => timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
const money = (name: string) => numeric(name, { precision: 14, scale: 2 })
export const managers = pgTable('facility_managers', {
  id: id(), email: text().unique().notNull(), name: text().notNull(), passwordHash: text('password_hash').notNull(),
  active: boolean().default(true).notNull(), createdAt: created(),
})
export const sessions = pgTable('sessions', {
  id: id(), tokenHash: text('token_hash').unique().notNull(), csrf: text().notNull(),
  managerId: uuid('manager_id').notNull().references(() => managers.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(), createdAt: created(),
})
export const categories = pgTable('categories', { id: id(), name: text().unique().notNull(), createdAt: created() })
export const inventory = pgTable('inventory_items', {
  id: id(), sku: text().unique().notNull(), name: text().notNull(),
  categoryId: uuid('category_id').notNull().references(() => categories.id),
  quantity: integer().default(0).notNull(), reorderPoint: integer('reorder_point').default(0).notNull(),
  unitCost: money('unit_cost').default('0').notNull(), archived: boolean().default(false).notNull(), createdAt: created(),
}, t => [
  index('inventory_category_idx').on(t.categoryId),
  check('inventory_nonnegative', sql`${t.quantity} >= 0 AND ${t.reorderPoint} >= 0 AND ${t.unitCost} >= 0`),
])
export const zones = pgTable('office_zones', {
  id: id(), name: text().notNull(), floor: text().notNull(), createdAt: created(),
}, t => [uniqueIndex('zone_floor_name').on(t.floor, t.name)])
export const assets = pgTable('assets', {
  id: id(), itemId: uuid('item_id').notNull().references(() => inventory.id),
  zoneId: uuid('zone_id').references(() => zones.id), tag: text().unique().notNull(), serial: text().unique(),
  condition: text().notNull(), status: text().default('active').notNull(), model: text().default('monitor').notNull(),
  warrantyUntil: date('warranty_until'), sceneSlot: integer('scene_slot'), createdAt: created(),
}, t => [index('asset_item_idx').on(t.itemId), index('asset_zone_idx').on(t.zoneId),
  uniqueIndex('asset_zone_scene_slot').on(t.zoneId, t.sceneSlot).where(sql`${t.status} <> 'retired'`),
  check('valid_scene_slot', sql`${t.sceneSlot} IS NULL OR (${t.sceneSlot} BETWEEN 1 AND 6 AND ${t.zoneId} IS NOT NULL)`),
  check('asset_status', sql`${t.status} IN ('active', 'service', 'retired')`)])
export const employees = pgTable('employees', {
  id: id(), name: text().notNull(), email: text().unique().notNull(), department: text().notNull(), createdAt: created(),
})
export const allocations = pgTable('asset_allocations', {
  id: id(), assetId: uuid('asset_id').notNull().references(() => assets.id),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  managerId: uuid('manager_id').notNull().references(() => managers.id),
  dueOn: date('due_on').notNull(), assignedAt: created(), returnedAt: timestamp('returned_at', { withTimezone: true }),
}, t => [uniqueIndex('one_open_allocation').on(t.assetId).where(sql`${t.returnedAt} IS NULL`), index('allocation_employee_idx').on(t.employeeId)])
export const suppliers = pgTable('suppliers', {
  id: id(), name: text().notNull(), email: text().notNull(), phone: text().notNull(), createdAt: created(),
})
export const orders = pgTable('purchase_orders', {
  id: id(), number: text().unique().notNull(), supplierId: uuid('supplier_id').notNull().references(() => suppliers.id),
  managerId: uuid('manager_id').notNull().references(() => managers.id),
  currency: text().notNull(), status: text().default('open').notNull(), createdAt: created(),
}, t => [index('orders_supplier_idx').on(t.supplierId), check('order_status', sql`${t.status} IN ('open','partial','received')`)])
export const orderItems = pgTable('purchase_order_items', {
  id: id(), orderId: uuid('order_id').notNull().references(() => orders.id), itemId: uuid('item_id').notNull().references(() => inventory.id),
  quantity: integer().notNull(), received: integer().default(0).notNull(), price: money('price').notNull(),
}, t => [uniqueIndex('order_item_unique').on(t.orderId, t.itemId),
  check('valid_order_line', sql`${t.quantity} > 0 AND ${t.received} BETWEEN 0 AND ${t.quantity} AND ${t.price} >= 0`)])
export const invoices = pgTable('purchase_invoices', {
  id: id(), orderId: uuid('order_id').notNull().references(() => orders.id), reference: text().notNull(),
  issuedOn: date('issued_on').notNull(), amount: money('amount').notNull(), status: text().default('unpaid').notNull(), createdAt: created(),
}, t => [uniqueIndex('invoice_order_ref').on(t.orderId, t.reference), check('invoice_amount', sql`${t.amount} >= 0`)])
export const movements = pgTable('stock_movements', {
  id: id(), itemId: uuid('item_id').notNull().references(() => inventory.id),
  managerId: uuid('manager_id').notNull().references(() => managers.id),
  orderItemId: uuid('order_item_id').references(() => orderItems.id), quantity: integer().notNull(),
  reason: text().notNull(), requestKey: uuid('request_key').unique().notNull(), createdAt: created(),
}, t => [index('movement_item_date_idx').on(t.itemId, t.createdAt), check('movement_nonzero', sql`${t.quantity} <> 0`)])
export const maintenance = pgTable('maintenance_records', {
  id: id(), assetId: uuid('asset_id').notNull().references(() => assets.id), title: text().notNull(),
  dueOn: date('due_on').notNull(), notes: text().default('').notNull(), cost: money('cost').default('0').notNull(),
  completedAt: timestamp('completed_at', { withTimezone: true }), createdAt: created(),
}, t => [index('maintenance_due_idx').on(t.completedAt, t.dueOn), index('maintenance_asset_idx').on(t.assetId),
  check('maintenance_cost', sql`${t.cost} >= 0`)])
export const notifications = pgTable('notifications', {
  id: id(), managerId: uuid('manager_id').notNull().references(() => managers.id),
  key: text().notNull(), type: text().notNull(), message: text().notNull(),
  readAt: timestamp('read_at', { withTimezone: true }), createdAt: created(),
}, t => [uniqueIndex('notification_dedupe').on(t.managerId, t.key), index('notification_unread_idx').on(t.managerId, t.readAt)])
export const activity = pgTable('activity_logs', {
  id: id(), managerId: uuid('manager_id').references(() => managers.id), action: text().notNull(),
  entityId: uuid('entity_id'), requestId: uuid('request_id'), createdAt: created(),
}, t => [index('activity_time_idx').on(t.createdAt)])
export const drafts = pgTable('ai_action_drafts', {
  id: id(), managerId: uuid('manager_id').notNull().references(() => managers.id), action: text().notNull(), input: jsonb().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(), executedAt: timestamp('executed_at', { withTimezone: true }), createdAt: created(),
})
