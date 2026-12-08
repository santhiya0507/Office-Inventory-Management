type StockFilter = 'all' | 'available' | 'low' | 'out'
type AlertType = 'all' | 'low' | 'warranty' | 'service' | 'unreturned'
type Report = 'inventory' | 'purchases' | 'stock' | 'maintenance' | 'allocations'

export type ConversationIntent =
  | { tool: 'search_inventory'; input: { query: string; filter: StockFilter } }
  | { tool: 'smart_alerts'; input: { type: AlertType } }
  | { tool: 'inventory_reports'; input: { report: Report } }
  | { tool: 'navigate'; input: { page: string } }
  | { text: string; suggestions: string[] }

const starters = ['Show available stock', 'What needs attention?', 'Summarize inventory']

export function conversationIntent(message: string, previous: string[] = []): ConversationIntent | undefined {
  const key = message.trim().replace(/[?!.,]+$/, '').trim()
  const lower = key.toLowerCase()
  if (/^(hi|hey|hello|good (morning|afternoon|evening))( facilityai)?$/i.test(key)) {
    return { text: 'Hey there! Want to check a stock count or see what needs your attention today?', suggestions: starters }
  }
  if (/^(thanks|thank you|cheers)( facilityai| so much)?$/i.test(key)) {
    return { text: 'You’re welcome! I’m here if you need another quick check.', suggestions: starters }
  }
  if (/^(help|what can you do|how can you help)$/i.test(key)) {
    return { text: 'I can look up an item, check what needs attention, or pull a quick report. Try “How many monitors do we have?”', suggestions: starters }
  }
  const nav = /^(?:open|go to|take me to)\s+(?:the\s+)?(.+?)(?:\s+page)?$/i.exec(key)
  if (nav) {
    const page = ({ overview: 'dashboard', 'stock movements': 'stock', allocation: 'allocations', 'activity log': 'activity' } as Record<string, string>)[nav[1].toLowerCase()] ?? nav[1].toLowerCase()
    if (['dashboard', 'inventory', 'assets', 'stock', 'allocations', 'suppliers', 'purchases', 'maintenance', 'reports', 'notifications', 'activity', 'settings'].includes(page)) {
      return { tool: 'navigate', input: { page } }
    }
  }
  if (/\bwarrant(?:y|ies)\b/i.test(key)) return { tool: 'smart_alerts', input: { type: 'warranty' } }
  if (/\b(?:overdue returns?|unreturned|due back)\b/i.test(key)) return { tool: 'smart_alerts', input: { type: 'unreturned' } }
  if (/\b(?:maintenance due|due for (?:maintenance|service)|upcoming maintenance)\b/i.test(key)) return { tool: 'smart_alerts', input: { type: 'service' } }
  if (/\b(?:needs? (?:my |your )?attention|facility alerts?|check alerts|any alerts)\b/i.test(key)) return { tool: 'smart_alerts', input: { type: 'all' } }
  if (/^(?:summari[sz]e (?:the )?inventory|inventory (?:summary|value)|total inventory value)$/i.test(key)) return { tool: 'inventory_reports', input: { report: 'inventory' } }
  const report = /^(?:summari[sz]e (?:the )?|show (?:the )?)?(purchases|stock movements|maintenance|allocations)\s*(?:summary|report)?$/i.exec(key)
  if (report) {
    const topic = report[1].toLowerCase()
    return { tool: 'inventory_reports', input: { report: topic === 'stock movements' ? 'stock' : topic as Report } }
  }
  if (/^(?:find an item|look up an item|check stock|check a stock count|inventory lookup)$/i.test(key)) {
    return { text: 'Which item should I check? Send me its name, SKU, or record ID.', suggestions: ['Show available stock', 'Show low-stock items'] }
  }
  const prior = previous.length ? conversationIntent(previous.at(-1)!, previous.slice(0, -1)) : undefined
  const priorQuery = prior && 'tool' in prior && prior.tool === 'search_inventory' ? prior.input.query : ''
  const filter = /\b(?:out of stock|sold out|zero stock)\b/.test(lower) ? 'out'
    : /\b(?:low[ -]stock|reorder)\b/.test(lower) ? 'low'
    : /\b(?:available stock|in stock|available)\b/.test(lower) ? 'available' : undefined
  const lookup = /^(?:how many\s+(.+?)(?:\s+(?:do we have|are available|are in stock|are out of stock|are left|are on hand))?|(?:find|search(?: for)?|look up|check stock for|what about|and what about)\s+(.+))$/i.exec(key)
  let query = (lookup?.[1] ?? lookup?.[2] ?? '').replace(/^(?:the\s+|sku\s+)+/i, '').trim()
  if (/^(?:available stock|out of stock|low[ -]stock)(?: items)?$/i.test(query)) query = ''
  if (/^(it|them|that|those|these|this item)$/i.test(query)) query = priorQuery
  if (query && query.length <= 160) return { tool: 'search_inventory', input: { query, filter: filter ?? 'all' } }
  if (filter) {
    const allItems = /^(?:show|list)\s+(?:me\s+)?(?:all\s+)?(?:available stock|low[ -]stock items|out[ -]of[ -]stock items)$/i.test(key)
    return { tool: 'search_inventory', input: { query: allItems ? '' : priorQuery, filter } }
  }
  if (previous.length && /^(?:find an item|look up an item|check stock|check a stock count|inventory lookup)[?!.]?$/i.test(previous.at(-1)!.trim()) && key.length <= 160) {
    return { tool: 'search_inventory', input: { query: key, filter: 'all' } }
  }
}
