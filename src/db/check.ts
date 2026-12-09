import { pool } from './client.js'

try {
  const { rows } = await pool.query(`select current_database() as database,
    to_regclass('public.facility_managers') as managers,
    to_regclass('public.assets') as assets,
    to_regclass('public.asset_allocations') as allocations`)
  const row = rows[0]
  console.log('Connected to database:', row.database)
  console.log('Required tables present:', Boolean(row.managers && row.assets && row.allocations))
  if (!row.managers || !row.assets || !row.allocations) process.exitCode = 1
  else {
    const counts = await pool.query(`select (select count(*) from facility_managers) as managers,
      (select count(*) from assets) as assets, (select count(*) from asset_allocations) as allocations`)
    console.log('Record counts:', counts.rows[0])
  }
} catch (error) {
  const failure = error as { code?: string; name?: string }
  console.error('Database check failed:', failure.code || failure.name || 'Unknown error')
  process.exitCode = 1
} finally {
  await pool.end()
}
