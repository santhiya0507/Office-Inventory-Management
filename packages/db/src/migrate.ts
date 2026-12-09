import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import { connectionOptions } from './connection.mjs'

const connectionString = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL
if (!connectionString) throw new Error('Set MIGRATION_DATABASE_URL or DATABASE_URL in .env')
const pool = new Pool(connectionOptions(connectionString, 'MIGRATION_DATABASE_URL or DATABASE_URL'))
try {
  await migrate(drizzle(pool), { migrationsFolder: 'packages/db/migrations' })
  console.log('Database migrations applied.')
} finally {
  await pool.end()
}
