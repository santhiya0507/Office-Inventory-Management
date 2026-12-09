import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { chromium, expect } from '@playwright/test'
import { hash } from 'argon2'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { managers } from '../packages/db/src/schema'

const databaseUrl = process.env.TEST_DATABASE_URL
test('Office workspace against PostgreSQL', { skip: !databaseUrl, timeout: 90_000 }, async t => {
  assert.match(new URL(databaseUrl!).pathname, /^\/office_test\w*$/, 'Use a dedicated office_test database.')
  const pool = new Pool({ connectionString: databaseUrl })
  const db = drizzle(pool)
  const email = 'manager-' + randomUUID() + '@example.test'
  const password = randomUUID()
  const prefix = randomUUID().slice(0, 8)
  const origin = 'http://127.0.0.1:' + (process.env.TEST_PORT || '3315')
  const children: ChildProcess[] = []
  let llmSelection: { name: string; arguments: string } | undefined
  let providerUnavailable = false
  const provider = createServer((request, response) => {
    request.resume()
    response.writeHead(providerUnavailable ? 503 : 200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: llmSelection }] } }] }))
  })
  t.after(async () => {
    for (const process of children) process.kill()
    provider.close()
    await pool.end()
  })
  await migrate(db, { migrationsFolder: 'packages/db/migrations' })
  await db.insert(managers).values({ email, name: 'Verification Manager', passwordHash: await hash(password) })
  await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve))
  const connection = provider.address()
  assert(connection && typeof connection === 'object')
  const env = {
    ...process.env, DATABASE_URL: databaseUrl, PORT: new URL(origin).port, BIND_HOST: '127.0.0.1', COOKIE_SECURE: 'false', NODE_ENV: 'test',
    LLM_API_KEY: 'test-only', LLM_MODEL: 'test-only', LLM_BASE_URL: 'http://127.0.0.1:' + connection.port,
  }
  const server = spawn(process.execPath, ['--import', 'tsx', 'apps/api/src/local.ts'], { env, stdio: 'inherit' })
  children.push(server)
  for (let attempt = 0; attempt < 75; attempt++) {
    if (await fetch(origin + '/api/v1/health').then(response => response.ok).catch(() => false)) break
    if (server.exitCode !== null) throw new Error('The test API exited early.')
    await delay(120)
  }

  let csrf = ''
  let cookie = ''
  async function request(path: string, body?: unknown, expected = 200, csrfOverride = csrf) {
    const response = await fetch(origin + '/api/v1/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrfOverride },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const result = await response.json()
    assert.equal(response.status, expected, JSON.stringify(result))
    return { result, response }
  }
  const action = async (command: string, value: unknown, status = 200) => (await request('commands/' + command, value, status)).result
  await request('inventory', undefined, 401)
  await request('assistant', { message: 'Read inventory' }, 401)
  await request('auth/login', { email, password: 'wrong' }, 401)
  const session = await request('auth/login', { email, password })
  csrf = session.result.csrf
  cookie = session.response.headers.get('set-cookie')!.split(';')[0]
  assert.match(session.response.headers.get('set-cookie')!, /HttpOnly/)
  await request('commands/category', { name: 'CSRF check' }, 403, '')
  await action('category', { name: '' }, 400)

  const category = await action('category', { name: 'Displays ' + prefix })
  const zone = await action('zone', { name: 'Studio ' + prefix, floor: 'Floor 2' })
  const item = await action('item', { name: 'Monitor ' + prefix, sku: 'DIS-' + prefix, categoryId: category.id, reorderPoint: 2, unitCost: '120.25' })
  const itemPayload = { itemId: item.id, quantity: 4, reason: 'Opening stock', requestKey: randomUUID() }
  const first = await action('adjust', itemPayload)
  assert.equal((await action('adjust', itemPayload)).id, first.id)
  await action('adjust', { ...itemPayload, quantity: 10 }, 409)
  await action('adjust', { ...itemPayload, quantity: -5, requestKey: randomUUID() }, 409)
  assert.equal((await request('inventory?q=' + prefix)).result[0].quantity, 4)
  const adjustments = await Promise.all([-3, -3].map(quantity => fetch(origin + '/api/v1/commands/adjust', {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf },
    body: JSON.stringify({ ...itemPayload, quantity, requestKey: randomUUID() }),
  })))
  assert.deepEqual(adjustments.map(result => result.status).sort(), [200, 409])
  assert.equal((await request('inventory?q=' + prefix)).result[0].quantity, 1)

  const assetPayload = { tag: 'MON-' + prefix, itemId: item.id, zoneId: zone.id, serial: null, warrantyUntil: null, condition: 'good', model: 'monitor', status: 'active', sceneSlot: 2 }
  const asset = await action('asset', assetPayload)
  await action('asset', { ...assetPayload, tag: 'DUP-' + prefix }, 409)
  const floor = await request('scene/assets?zoneId=' + zone.id)
  assert.equal(floor.result[0].id, asset.id)
  assert.equal(floor.result[0].sceneSlot, 2)
  const employee = await action('employee', { name: 'Taylor Finch', email: 'taylor-' + prefix + '@example.test', department: 'Operations' })
  const allocation = { assetId: asset.id, employeeId: employee.id, dueOn: '2030-02-01' }
  const assignment = await action('allocate', allocation)
  await action('allocate', allocation, 409)
  await action('return', { id: assignment.id })
  await action('return', { id: assignment.id }, 409)

  const supplier = await action('supplier', { name: 'Supplier ' + prefix, email: 'supplier-' + prefix + '@example.test', phone: '+1 555 0100' })
  const order = await action('order', { number: 'PO-' + prefix, supplierId: supplier.id, currency: 'USD', lines: [{ itemId: item.id, quantity: 5, price: '110.00' }] })
  const [line] = (await request('purchases/' + order.id)).result.lines
  const receipt = { lineId: line.id, quantity: 2, requestKey: randomUUID() }
  const received = await action('receive', receipt)
  assert.equal((await action('receive', receipt)).id, received.id)
  await action('receive', { ...receipt, quantity: 4, requestKey: randomUUID() }, 409)
  assert.equal((await request('purchases/' + order.id)).result.lines[0].received, 2)
  await action('receive', { ...receipt, quantity: 3, requestKey: randomUUID() })
  await action('invoice', { orderId: order.id, reference: 'INV-1', issuedOn: '2026-12-05', amount: '550.00', status: 'unpaid' })
  assert.equal((await request('suppliers/' + supplier.id + '/purchases')).result[0].status, 'received')
  assert.equal((await request('purchases/' + order.id)).result.invoices.length, 1)
  const maintenance = await action('maintenance', { assetId: asset.id, title: 'Inspection', dueOn: '2026-12-05', notes: '' })
  await action('complete-maintenance', { id: maintenance.id, cost: '15.00' })

  llmSelection = { name: 'search_inventory', arguments: JSON.stringify({ query: prefix, filter: 'available' }) }
  const search = await request('assistant', { message: 'Find this inventory item' })
  assert.equal(search.result.data[0].stock, 6)
  llmSelection = { name: 'prepare_draft', arguments: JSON.stringify({ action: 'adjust', input: { itemId: item.id, quantity: 2, reason: 'Recount correction' } }) }
  const draft = await request('assistant', { message: 'Prepare a stock adjustment' })
  assert.equal((await request('inventory?q=' + prefix)).result[0].quantity, 6)
  const confirmation = 'assistant/drafts/' + draft.result.draft.id + '/confirm'
  await request(confirmation, {}, 403, '')
  await request(confirmation, {})
  await request(confirmation, {}, 409)
  assert.equal((await request('inventory?q=' + prefix)).result[0].quantity, 8)
  const stale = await request('assistant', { message: 'Prepare a second adjustment' })
  await action('adjust', { ...itemPayload, quantity: 1, requestKey: randomUUID() })
  await request('assistant/drafts/' + stale.result.draft.id + '/confirm', {}, 409)
  llmSelection = { name: 'execute_sql', arguments: JSON.stringify({ query: 'delete from inventory_items' }) }
  assert.match((await request('assistant', { message: 'Run an unknown tool' })).result.text, /available stock/)
  providerUnavailable = true
  await request('assistant', { message: 'Draft an order for tomorrow' }, 503)
  const overview = await request('assistant', { message: 'Summarize inventory' })
  assert(overview.result.data.totals.items >= 1)
  const clarify = await request('assistant', { message: 'Find an item' })
  assert.match(clarify.result.text, /Which item/)
  const followUp = await request('assistant', { message: 'DIS-' + prefix, history: ['Find an item'] })
  assert.equal(followUp.result.data[0].stock, 9)
  const filtered = await request('assistant', { message: 'Is it in stock?', history: ['Find an item', 'DIS-' + prefix] })
  assert.equal(filtered.result.data[0].sku, 'DIS-' + prefix)
  await request('assistant', { message: 'Hello', history: Array(7).fill('previous') }, 400)
  providerUnavailable = false
  const alertsItem = await action('item', { name: 'Reorder ' + prefix, sku: 'LOW-' + prefix, categoryId: category.id, reorderPoint: 2, unitCost: '0' })
  async function notify() {
    await new Promise<void>((resolve, reject) => {
      const job = spawn(process.execPath, ['--import', 'tsx', 'apps/api/src/notify.ts'], { env, stdio: 'inherit' })
      job.on('error', reject)
      job.on('exit', code => code === 0 ? resolve() : reject(new Error('Notification job failed.')))
    })
  }
  await notify()
  await notify()
  const notices = (await request('notifications')).result.filter((note: { key: string }) => note.key.includes(alertsItem.id))
  assert.equal(notices.length, 1)
  await action('read-notification', { id: notices[0].id })
  assert((await request('notifications')).result.find((note: { id: string }) => note.id === notices[0].id).readAt)
  assert.equal((await request('activity')).result.filter((log: { entityId: string }) => log.entityId === first.id).length, 1)

  if (process.env.TEST_BROWSER === '1') {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
    t.after(() => browser.close())
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
    page.on('pageerror', error => console.error('Browser error:', error.message))
    await page.goto(origin)
    await page.getByLabel('Email address').fill(email)
    await page.getByLabel('Password').fill(password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('heading', { name: 'Workspace overview' })).toBeVisible()
    await expect(page.locator('canvas')).toBeVisible()
    providerUnavailable = true
    await page.getByRole('button', { name: 'FacilityAI', exact: true }).click()
    await page.getByRole('button', { name: /Find an item/ }).click()
    await expect(page.getByText(/Which item should I check/)).toBeVisible()
    await page.getByRole('textbox', { name: 'Message FacilityAI' }).fill('DIS-' + prefix)
    await page.getByRole('button', { name: 'Send message' }).click()
    await expect(page.getByText('I found Monitor ' + prefix + '. There are 9 on hand.')).toBeVisible()
    await page.getByText('See 1 matching record').click()
    await expect(page.getByRole('log').getByText('DIS-' + prefix, { exact: true }).last()).toBeVisible()
    await page.getByRole('button', { name: 'New conversation' }).click()
    await expect(page.getByRole('heading', { name: 'Hi, Verification.' })).toBeVisible()
    await page.getByRole('button', { name: 'Close assistant' }).click()
    providerUnavailable = false
    const zonePicker = page.getByLabel('Office zone', { exact: true })
    await expect(page.getByRole('heading', { name: /^Floor 2 · Studio/ })).toBeVisible()
    if (await zonePicker.count()) await zonePicker.selectOption(zone.id)
    await expect(page.getByText('1 on floor')).toBeVisible()
    if (process.env.TEST_SCREENSHOT) await page.screenshot({ path: process.env.TEST_SCREENSHOT })
    await page.getByRole('button', { name: 'Equipment list' }).click()
    await page.getByRole('button', { name: new RegExp(assetPayload.tag) }).click()
    await expect(page.getByRole('dialog')).toContainText(assetPayload.tag)
    await page.getByRole('button', { name: 'Close panel' }).click()
    await page.getByRole('link', { name: 'Inventory', exact: true }).click()
    await page.getByRole('button', { name: 'Add category' }).click()
    await page.getByLabel('Category name').fill('Browser category ' + prefix)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('Changes saved.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Add item' }).click()
    await page.getByLabel('Item name').fill('Browser keyboard ' + prefix)
    await page.getByLabel('SKU', { exact: true }).fill('BROWSER-' + prefix)
    await page.getByLabel('Category', { exact: true }).selectOption({ label: 'Browser category ' + prefix })
    await page.getByLabel('Reorder point').fill('1')
    await page.getByLabel('Unit cost').fill('45.00')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('textbox', { name: 'Search inventory' }).fill('BROWSER-' + prefix)
    await expect(page.getByRole('button', { name: 'Browser keyboard ' + prefix })).toBeVisible()
    await page.getByRole('link', { name: 'Reports' }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export inventory CSV' }).click()
    assert.equal((await download).suggestedFilename(), 'inventory-by-category.csv')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: 'Open navigation' }).click()
    await page.getByRole('link', { name: 'Settings' }).click()
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
    await page.getByRole('button', { name: 'Sign out' }).click()
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()

    const noWebGl = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--disable-webgl'] })
    t.after(() => noWebGl.close())
    const fallback = await noWebGl.newPage()
    await fallback.goto(origin)
    await expect(fallback.getByLabel('Static office floor plan')).toBeVisible()
  }

  await request('auth/logout', {})
  await request('summary', undefined, 401)
})
