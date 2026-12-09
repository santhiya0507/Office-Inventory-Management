import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { resolve } from 'node:path'
import { verify } from 'argon2'
import { and, desc, eq, gt, sql } from 'drizzle-orm'
import express, { type Request } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { db } from '../../../packages/db/src/client'
import * as s from '../../../packages/db/src/schema'
import { ask, confirmDraft, ProviderUnavailable } from './assistant'
import { commands, Conflict, perform, type Action } from './operations'
import { alerts, assetRows, inventoryList, lists, purchaseDetails, sceneZones, summary } from './queries'

const app = express()
const api = express.Router()
app.disable('x-powered-by')
app.use((_req, res, next) => {
  res.locals.requestId = randomUUID()
  res.set({ 'X-Request-ID': res.locals.requestId, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' })
  next()
})
app.use(express.json({ limit: '48kb' }))
app.use('/api/v1', api)
const cookie = 'office_session'
const cookieOptions = {
  httpOnly: true, sameSite: 'lax' as const, secure: process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production', path: '/',
}
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
const sessionToken = (req: Request) => req.headers.cookie?.split(';').map(value => value.trim())
  .find(value => value.startsWith(cookie + '='))?.slice(cookie.length + 1)
const sessionWindow = 8 * 60 * 60 * 1000
const loginLimit = rateLimit({ windowMs: 15 * 60_000, limit: 20, message: { error: 'Too many sign-in attempts. Try again later.' } })

api.get('/health', async (_req, res) => {
  res.set('Cache-Control', 'no-store')
  await db.execute(sql`select 1`)
  res.json({ status: 'ok' })
})
api.post('/auth/login', loginLimit, async (req, res) => {
  const credentials = z.object({ email: z.email(), password: z.string().min(1).max(200) }).parse(req.body)
  const [manager] = await db.select().from(s.managers).where(eq(s.managers.email, credentials.email.toLowerCase()))
  if (!manager?.active || !(await verify(manager.passwordHash, credentials.password))) {
    res.status(401).json({ error: 'Email or password is incorrect.' })
    return
  }
  const token = randomBytes(32).toString('hex')
  const csrf = randomBytes(32).toString('hex')
  const expiresAt = new Date(Date.now() + sessionWindow)
  await db.transaction(async tx => {
    const previous = sessionToken(req)
    if (previous) await tx.delete(s.sessions).where(eq(s.sessions.tokenHash, digest(previous)))
    await tx.delete(s.sessions).where(sql`${s.sessions.expiresAt} <= now()`)
    await tx.insert(s.sessions).values({ managerId: manager.id, tokenHash: digest(token), csrf, expiresAt })
    await tx.insert(s.activity).values({ managerId: manager.id, action: 'sign-in', entityId: manager.id, requestId: res.locals.requestId })
  })
  res.set('Cache-Control', 'no-store').cookie(cookie, token, { ...cookieOptions, maxAge: sessionWindow })
    .json({ user: { id: manager.id, name: manager.name, email: manager.email }, csrf })
})
api.use(async (req, res, next) => {
  const token = sessionToken(req)
  const [session] = token ? await db.select({
    id: s.sessions.id, csrf: s.sessions.csrf,
    user: { id: s.managers.id, name: s.managers.name, email: s.managers.email },
  }).from(s.sessions).innerJoin(s.managers, eq(s.sessions.managerId, s.managers.id))
    .where(and(eq(s.sessions.tokenHash, digest(token)), gt(s.sessions.expiresAt, new Date()), eq(s.managers.active, true))) : []
  res.set('Cache-Control', 'no-store')
  if (!session) { res.status(401).json({ error: 'Sign in to continue.' }); return }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const supplied = Buffer.from(req.get('x-csrf-token') || '')
    const expected = Buffer.from(session.csrf)
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      res.status(403).json({ error: 'Security token expired. Refresh and try again.' })
      return
    }
  }
  res.locals.session = session
  next()
})
api.get('/auth/me', (_req, res) => res.json({ user: res.locals.session.user, csrf: res.locals.session.csrf }))
api.post('/auth/logout', async (_req, res) => {
  await db.delete(s.sessions).where(eq(s.sessions.id, res.locals.session.id))
  res.clearCookie(cookie, cookieOptions).json({ ok: true })
})
api.get('/summary', async (_req, res) => res.json(await summary()))
const offset = z.coerce.number().int().min(0).max(100_000).default(0)
api.get('/inventory', async (req, res) => {
  const query = z.string().max(160).default('').parse(req.query.q)
  const filter = z.enum(['all', 'low', 'out', 'available']).default('all').parse(req.query.filter)
  res.json(await inventoryList(query, offset.parse(req.query.offset), filter))
})
api.get('/scene/zones', async (_req, res) => res.json(await sceneZones()))
api.get('/scene/workstations', async (req, res) => res.json(await assetRows(0, z.uuid().parse(req.query.zoneId))))
api.get('/scene/assets', async (req, res) => res.json(await assetRows(0, z.uuid().parse(req.query.zoneId))))
for (const [name, query] of Object.entries(lists)) {
  api.get('/' + name, async (req, res) => res.json(await query(offset.parse(req.query.offset))))
}
api.get('/suppliers/:id/purchases', async (req, res) => {
  const id = z.uuid().parse(req.params.id)
  res.json(await db.select().from(s.orders).where(eq(s.orders.supplierId, id))
    .orderBy(desc(s.orders.createdAt), s.orders.id).limit(50).offset(offset.parse(req.query.offset)))
})
api.get('/purchases/:id', async (req, res) => res.json(await purchaseDetails(z.uuid().parse(req.params.id))))
api.get('/alerts', async (_req, res) => res.json(await alerts()))
api.get('/notifications', async (req, res) => res.json(await db.select().from(s.notifications)
  .where(eq(s.notifications.managerId, res.locals.session.user.id))
  .orderBy(desc(s.notifications.createdAt), s.notifications.id).limit(50).offset(offset.parse(req.query.offset))))
api.post('/commands/:action', async (req, res) => {
  const action = req.params.action
  if (!Object.hasOwn(commands, action)) { res.status(404).json({ error: 'Unknown action.' }); return }
  res.json(await perform(action as Action, res.locals.session.user.id, req.body, res.locals.requestId))
})
api.post('/assistant', rateLimit({
  windowMs: 60_000, limit: 15, keyGenerator: (_req, res) => res.locals.session.user.id,
  message: { error: 'Too many assistant requests. Try again in a minute.' },
}), async (req, res) => {
  const turn = z.string().trim().min(1).max(1500)
  const { message, history } = z.object({ message: turn, history: z.array(turn).max(6).default([]) }).parse(req.body)
  res.json(await ask(message, res.locals.session.user.id, history))
})
api.post('/assistant/drafts/:id/confirm', async (req, res) =>
  res.json(await confirmDraft(z.uuid().parse(req.params.id), res.locals.session.user.id, res.locals.requestId)))
api.use((_req, res) => res.status(404).json({ error: 'Endpoint not found.' }))

app.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint not found.' }))
if (process.env.VERCEL !== '1') {
  app.use(express.static(resolve('dist')))
  app.get(/.*/, (_req, res) => res.sendFile(resolve('dist/index.html')))
}
app.use((error: unknown, _req: Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof z.ZodError) {
    res.status(400).json({ error: error.issues.map(issue => [issue.path.join('.'), issue.message].filter(Boolean).join(' — ')).join('. ') })
    return
  }
  if (error instanceof Conflict) { res.status(409).json({ error: error.message }); return }
  if (error instanceof ProviderUnavailable) { res.status(503).json({ error: error.message }); return }
  const failure = error as { code?: string; status?: number; cause?: { code?: string } }
  const code = failure.cause?.code || failure.code
  if (['23503', '23505', '23514', '40001', '40P01'].includes(code ?? '')) {
    res.status(409).json({ error: code === '23505' ? 'A record with these unique details already exists.' : 'The record conflicts with current data. Refresh and try again.' })
    return
  }
  if (failure.status === 400 || failure.status === 413) { res.status(failure.status).json({ error: 'Invalid request body.' }); return }
  console.error('Request failed', { requestId: res.locals.requestId, code, name: error instanceof Error ? error.name : 'UnknownError' })
  res.status(500).json({ error: 'The service could not complete this request.' })
})

export default app