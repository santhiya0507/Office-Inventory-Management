import { hash } from 'argon2'
import { z } from 'zod'
import { db, pool } from '../../../packages/db/src/client'
import { managers } from '../../../packages/db/src/schema'

try {
  const manager = z.object({
    email: z.email().transform(value => value.toLowerCase()),
    name: z.string().trim().min(1).max(100),
    password: z.string().min(12).max(200),
  }).parse({ email: process.env.MANAGER_EMAIL, name: process.env.MANAGER_NAME, password: process.env.MANAGER_PASSWORD })
  await db.insert(managers).values({ email: manager.email, name: manager.name, passwordHash: await hash(manager.password) })
  console.log('Facility Manager created.')
} catch (error) {
  console.error(error instanceof z.ZodError ? error.issues.map(issue => issue.path.join('.')).join(', ') + ' failed validation' : 'Could not create the Facility Manager. Check connectivity and email uniqueness.')
  process.exitCode = 1
} finally {
  await pool.end()
}
