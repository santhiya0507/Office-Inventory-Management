import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { connectionOptions } from './connection.mjs'
import * as schema from './schema.js'

export const pool = new Pool(connectionOptions(process.env.DATABASE_URL))
// An idle connection can be closed by Neon; prevent unhandled pool errors.
pool.on('error', (error: Error) => console.error('Idle PostgreSQL connection error', { name: error.name }))
export const db = drizzle(pool, { schema })
export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0]
