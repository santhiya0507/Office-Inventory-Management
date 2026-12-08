import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import * as schema from './schema'

if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL in .env')
export const pool = new Pool({ connectionString: process.env.DATABASE_URL })
export const db = drizzle(pool, { schema })
export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0]
