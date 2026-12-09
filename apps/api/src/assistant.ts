import { randomUUID } from 'node:crypto'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../../../packages/db/src/client'
import { drafts, assets, maintenance, movements, inventory } from '../../../packages/db/src/schema'
import { commands, Conflict, execute } from './operations'
import { alerts, inventoryList, summary } from './queries'
import { conversationIntent } from './conversation'

const pages = ['dashboard', 'inventory', 'assets', 'stock', 'allocations', 'suppliers', 'purchases', 'maintenance', 'reports', 'notifications', 'activity', 'settings'] as const
const draftActions = ['item', 'order', 'adjust', 'allocate'] as const
const tools = {
  search_inventory: {
    schema: z.object({ query: z.string().max(160), filter: z.enum(['all', 'available', 'low', 'out']) }),
    description: 'Find stock by item name, SKU, or ID. Use an empty query to list by stock status.',
  },
  inventory_reports: {
    schema: z.object({ report: z.enum(['inventory', 'purchases', 'stock', 'maintenance', 'allocations']) }),
    description: 'Get a live summary for the requested report.',
  },
  smart_alerts: {
    schema: z.object({ type: z.enum(['all', 'low', 'warranty', 'service', 'unreturned']) }),
    description: 'Check low stock, warranty expirations, maintenance due, and overdue returns.',
  },
  recommendations: {
    schema: z.object({ type: z.enum(['reorder', 'frequent_service', 'unusual_movements']) }),
    description: 'Find reorder candidates, assets serviced at least three times in 90 days, or movements of 100 units or more in 30 days.',
  },
  navigate: { schema: z.object({ page: z.enum(pages) }), description: 'Open an internal application page.' },
  clarify_request: {
    schema: z.object({ missing: z.enum(['item', 'quantity', 'reason', 'category', 'supplier', 'employee', 'asset', 'date', 'order_details', 'goal']) }),
    description: 'Ask a friendly follow-up when you need a missing detail before choosing a data tool or preparing a draft.',
  },
  prepare_draft: {
    schema: z.object({ action: z.enum(draftActions), input: z.record(z.string(), z.unknown()) }),
    description: 'Prepare a change for human review. For item supply name, sku, categoryId, reorderPoint, unitCost as a decimal string. For order supply number, supplierId, currency, lines with itemId, quantity, price as decimal string. For adjust supply itemId, signed quantity, reason. For allocate supply assetId, employeeId, dueOn. Never guess IDs. Ask for missing fields.',
  },
}

type ToolName = keyof typeof tools
type DraftAction = (typeof draftActions)[number]
export class ProviderUnavailable extends Error {}

function overloadedResult(type: string, data: unknown, page: string) {
  return { text: type, data, page }
}

async function report(name: string) {
  const totals = await summary()
  switch (name) {
    case 'purchases': return totals.purchases
    case 'stock': return totals.stock
    case 'maintenance': return totals.service
    case 'allocations': return totals.asset
    default: return { totals: totals.inventory, categories: totals.category }
  }
}

async function recommend(type: string) {
  if (type === 'reorder') return (await inventoryList('', 0, 'low')).map(row => ({ sku: row.sku, item: row.name, stock: row.quantity, threshold: row.reorderPoint }))
  if (type === 'frequent_service') return db.select({
    tag: assets.tag, completedIn90Days: sql<number>`count(*)::int`,
  }).from(maintenance).innerJoin(assets, eq(assets.id, maintenance.assetId))
    .where(sql`${maintenance.completedAt} >= now() - interval '90 days'`)
    .groupBy(assets.id).having(sql`count(*) >= 3`).orderBy(sql`count(*) desc`).limit(50)
  return db.select({ item: inventory.name, units: movements.quantity, reason: movements.reason, date: movements.createdAt })
    .from(movements).innerJoin(inventory, eq(inventory.id, movements.itemId))
    .where(sql`abs(${movements.quantity}) >= 100 and ${movements.createdAt} >= now() - interval '30 days'`).limit(50)
}

async function runTool(tool: ToolName, raw: unknown, actor: string) {
  switch (tool) {
    case 'search_inventory': {
      const { query, filter } = tools[tool].schema.parse(raw)
      let rows = await inventoryList(query, 0, filter)
      if (!rows.length && /^[a-z ]+$/i.test(query) && /[a-z]{3}s$/i.test(query) && !/ss$/i.test(query)) {
        const singular = query.replace(/ies$/i, 'y').replace(/(?:ches|shes|xes)$/i, ending => ending.slice(0, -2))
        rows = await inventoryList(singular === query ? query.slice(0, -1) : singular, 0, filter)
      }
      const text = rows.length === 1 ? `I found ${rows[0].name}. There are ${rows[0].quantity} on hand.`
        : rows.length ? `Here’s what I found in inventory. ${rows.length === 50 ? 'Showing the first 50 matches.' : `${rows.length} items matched.`}`
        : query ? `I couldn’t find a match for “${query}” with that stock filter. Want to try another name or SKU?`
        : filter === 'low' || filter === 'out' ? 'No items match that stock alert right now.' : 'There aren’t any matching inventory items yet.'
      return { text, data: rows.map(row => ({
        item: row.name, sku: row.sku, stock: row.quantity, category: row.category,
      })), page: 'inventory', suggestions: ['Show low-stock items', 'What needs attention?'] }
    }
    case 'inventory_reports': {
      const { report: name } = tools[tool].schema.parse(raw)
      return { text: name === 'inventory' ? 'Here’s the current inventory picture, based on recorded stock and unit costs.' : `Here’s the latest ${name} summary from your workspace.`,
        data: await report(name), page: 'reports', suggestions: ['What needs attention?', 'Show available stock'] }
    }
    case 'smart_alerts': {
      const { type } = tools[tool].schema.parse(raw)
      const data = await alerts()
      const results = { ...data, low: data.low.map(row => ({ item: row.name, stock: row.quantity, threshold: row.reorderPoint })) }
      const dataForAlert = type === 'all' ? Object.fromEntries(Object.entries(results).filter(([, records]) => records.length)) : results[type]
      const hasAlerts = type === 'all' ? Object.keys(dataForAlert).length > 0 : results[type].length > 0
      return { text: hasAlerts ? 'Here’s what could use your attention.' : 'You’re clear on those alerts right now.', data: hasAlerts ? dataForAlert : undefined,
        page: 'notifications', suggestions: ['Check overdue returns', 'Upcoming maintenance', 'Show available stock'] }
    }
    case 'recommendations': {
      const { type } = tools[tool].schema.parse(raw)
      const descriptions = {
        reorder: 'Items at or below reorder point',
        frequent_service: 'Assets serviced at least three times in 90 days',
        unusual_movements: 'Movements of 100 units or more in the past 30 days',
      }
      return overloadedResult(descriptions[type], await recommend(type), type === 'reorder' ? 'inventory' : type === 'frequent_service' ? 'maintenance' : 'stock')
    }
    case 'navigate':
      return { text: 'Of course. You can jump there from here.', ...tools[tool].schema.parse(raw) }
    case 'clarify_request': {
      const { missing } = tools[tool].schema.parse(raw)
      const question = {
        item: 'Which item should I check? A name, SKU, or record ID works.',
        quantity: 'What quantity should I use? For a stock adjustment, tell me whether to add or remove it.',
        reason: 'What’s the reason for this stock adjustment?',
        category: 'Which category should this item go in? Please send its record ID.',
        supplier: 'Which supplier should I use? Please send their record ID.',
        employee: 'Who should receive the asset? Please send the employee record ID.',
        asset: 'Which asset are we working with? Please send its record ID.',
        date: 'What date should I use? You can enter it as YYYY-MM-DD.',
        order_details: 'What should go on the order? Include the order number, currency, item IDs, quantities, and unit prices.',
        goal: 'What would you like to check first: stock, alerts, or a report?',
      }
      return { text: question[missing], suggestions: missing === 'goal' ? ['Find an item', 'What needs attention?'] : [] }
    }
    case 'prepare_draft': {
      const { action, input } = tools[tool].schema.parse(raw)
      const parsed = commands[action].schema.parse(action === 'adjust' ? { ...input, requestKey: randomUUID() } : input)
      let expectedQuantity: number | undefined
      if (action === 'adjust' && 'itemId' in parsed) {
        const [item] = await db.select({ quantity: inventory.quantity }).from(inventory)
          .where(and(eq(inventory.id, parsed.itemId), eq(inventory.archived, false)))
        if (!item) throw new Conflict('The inventory item is unavailable.')
        expectedQuantity = item.quantity
      }
      const [row] = await db.insert(drafts).values({
        managerId: actor, action, input: { values: parsed, expectedQuantity }, expiresAt: new Date(Date.now() + 15 * 60_000),
      }).returning()
      return { text: 'Review these details before saving.', data: expectedQuantity === undefined ? parsed : { ...parsed, currentStock: expectedQuantity }, draft: { id: row.id, action, expiresAt: row.expiresAt } }
    }
  }
}

export async function ask(message: string, actor: string, history: string[] = []) {
  const intent = conversationIntent(message, history)
  if (intent && !('tool' in intent)) return intent
  const key = process.env.LLM_API_KEY
  const model = process.env.LLM_MODEL
  if (!key || !model) {
    if (intent) return runTool(intent.tool, intent.input, actor)
    return {
      text: 'I can help with live stock, alerts, and reports. Tell me an item name or SKU to check. Drafting changes and broader requests are available when a language model is connected.',
      suggestions: ['Find an item', 'Show available stock', 'What needs attention?'],
    }
  }
  let choice: { message?: { tool_calls?: { function?: { name?: string; arguments?: string } }[] } }
  try {
    const endpoint = (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '')
    const response = await fetch(endpoint + '/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: 'You route requests for FacilityAI. Use one registered tool for operational requests. Use recent user messages to resolve references, but only act on the current message. Use exact identifiers from the user. Call clarify_request for missing information or an ambiguous request. You cannot save changes.' },
          ...history.map(content => ({ role: 'user', content })),
          { role: 'user', content: message },
        ],
        tools: Object.entries(tools).map(([name, tool]) => ({
          type: 'function', function: { name, description: tool.description, parameters: z.toJSONSchema(tool.schema) },
        })),
        parallel_tool_calls: false,
      }),
    })
    if (!response.ok) throw new Error('Provider returned an error')
    choice = (await response.json()).choices?.[0]
  } catch {
  if (intent) return runTool(intent.tool, intent.input, actor)

  return {
    text: 'I am FacilityAI, your dedicated office inventory assistant. Please ask questions related to your office database, inventory, assets, employee allocations, purchases, or maintenance.',
    suggestions: [
      'Show available stock',
      'Show low-stock items',
      'Summarize inventory'
    ]
  }
}
  const selected = choice?.message?.tool_calls?.[0]?.function
  if (!selected?.name || !Object.hasOwn(tools, selected.name)) {
    if (!selected?.name && intent) return runTool(intent.tool, intent.input, actor)
    return {

  text: 'I can only assist with questions related to your office inventory and workspace database. Please ask a relevant question.'

}


  }
  let args: unknown
  try {
    args = JSON.parse(selected.arguments ?? '{}')
  } catch {
    throw new ProviderUnavailable('FacilityAI received an unreadable tool request. Try again.')
  }
  try {
    return await runTool(selected.name as ToolName, args, actor)
  } catch (error) {
    if (error instanceof z.ZodError) return { text: 'The request needs more detail. Check record IDs, quantities, and dates before retrying.' }
    throw error
  }
}

export async function confirmDraft(id: string, actor: string, requestId: string) {
  return db.transaction(async tx => {
    const [draft] = await tx.select().from(drafts)
      .where(and(eq(drafts.id, id), eq(drafts.managerId, actor), isNull(drafts.executedAt))).for('update')
    if (!draft || draft.expiresAt <= new Date() || !draftActions.includes(draft.action as DraftAction)) {
      throw new Conflict('This draft is unavailable, expired, or already saved.')
    }
    const payload = z.object({ values: z.record(z.string(), z.unknown()), expectedQuantity: z.number().int().optional() }).parse(draft.input)
    if (draft.action === 'adjust' && payload.expectedQuantity !== undefined) {
      const itemId = z.uuid().parse(payload.values.itemId)
      const requestKey = z.uuid().parse(payload.values.requestKey)
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${requestKey}, 0))`)
      const [item] = await tx.select({ quantity: inventory.quantity }).from(inventory)
        .where(and(eq(inventory.id, itemId), eq(inventory.archived, false))).for('update')
      if (item?.quantity !== payload.expectedQuantity) throw new Conflict('The stock balance changed after this draft was prepared. Ask for a new draft.')
    }
    const result = await execute(tx, draft.action as DraftAction, actor, payload.values, requestId)
    await tx.update(drafts).set({ executedAt: new Date() }).where(eq(drafts.id, id))
    return result
  })
}
