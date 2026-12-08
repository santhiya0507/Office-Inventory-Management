import { setTimeout as delay } from 'node:timers/promises'
import { sql } from 'drizzle-orm'
import { db, pool } from '../../../packages/db/src/client'

async function refreshNotifications() {
  const result = await db.execute(sql`
    insert into notifications (manager_id, key, type, message)
    select manager.id, alert.key, alert.type, alert.message
    from facility_managers manager
    cross join (
      select 'stock:' || id || ':' || current_date as key, 'stock' as type, name || ' is at or below its reorder point.' as message
      from inventory_items where archived = false and quantity <= reorder_point
      union all
      select 'warranty:' || id || ':' || warranty_until, 'warranty', tag || ' warranty expires on ' || warranty_until
      from assets where status <> 'retired' and warranty_until between current_date and current_date + 30
      union all
      select 'maintenance:' || id || ':' || due_on, 'maintenance', title || ' is due on ' || due_on
      from maintenance_records where completed_at is null and due_on <= current_date + 30
      union all
      select 'return:' || al.id || ':' || al.due_on, 'allocation', a.tag || ' was due to return on ' || al.due_on
      from asset_allocations al join assets a on a.id = al.asset_id where returned_at is null and due_on < current_date
    ) alert
    where manager.active
    on conflict (manager_id, key) do nothing
  `)
  console.log('Notifications added:', result.rowCount)
}

const interval = Number(process.env.NOTIFY_INTERVAL_MINUTES || 0)
try {
  if (!Number.isFinite(interval) || interval < 0 || (interval > 0 && interval < 1)) {
    throw new Error('NOTIFY_INTERVAL_MINUTES must be zero or at least one minute.')
  }
  if (!interval) await refreshNotifications()
  else {
    for (;;) {
      try { await refreshNotifications() }
      catch (error) { console.error('Notification refresh failed', error instanceof Error ? error.name : 'UnknownError') }
      await delay(interval * 60_000)
    }
  }
} finally {
  await pool.end()
}
