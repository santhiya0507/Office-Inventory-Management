import { lazy, Suspense, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Box, Plus, Search, X } from 'lucide-react'
import { api, number, type Row, useData } from './api'
import { Button } from './components/ui/button'
const ItemPreview = lazy(() => import('./scene').then(module => ({ default: module.ItemPreview })))

type Column = [key: string, label: string]
const resources = {
  inventory: { title: 'Inventory', description: 'Track catalog items, balances, and reorder levels.', columns: [['name', 'Item'], ['sku', 'SKU'], ['category', 'Category'], ['quantity', 'On hand'], ['reorderPoint', 'Reorder point'], ['unitCost', 'Unit cost']], action: 'item', label: 'Add item' },
  assets: { title: 'Assets', description: 'Inspect equipment, condition, and assignments.', columns: [['tag', 'Asset tag'], ['item', 'Equipment'], ['zone', 'Zone'], ['condition', 'Condition'], ['status', 'Status'], ['assignedTo', 'Assigned to']], action: 'asset', label: 'Add asset' },
  stock: { title: 'Stock movements', description: 'Review receipts and adjustments in the stock ledger.', columns: [['item', 'Item'], ['quantity', 'Change'], ['reason', 'Reason'], ['createdAt', 'Recorded']], action: 'adjust', label: 'Adjust stock' },
  allocations: { title: 'Allocations', description: 'Assign equipment and track returns.', columns: [['asset', 'Asset'], ['employee', 'Employee'], ['assignedAt', 'Assigned'], ['dueOn', 'Due'], ['returnedAt', 'Returned']], action: 'allocate', label: 'Assign asset' },
  suppliers: { title: 'Suppliers', description: 'Manage purchasing contacts and view order history.', columns: [['name', 'Supplier'], ['email', 'Email'], ['phone', 'Phone']], action: 'supplier', label: 'Add supplier' },
  purchases: { title: 'Purchases', description: 'Manage purchase orders, receiving, and invoices.', columns: [['number', 'Order'], ['supplier', 'Supplier'], ['currency', 'Currency'], ['status', 'Status'], ['createdAt', 'Created']], action: 'order', label: 'New order' },
  maintenance: { title: 'Maintenance', description: 'Schedule equipment service and record completions.', columns: [['title', 'Service'], ['asset', 'Asset'], ['dueOn', 'Due'], ['completedAt', 'Completed'], ['cost', 'Cost']], action: 'maintenance', label: 'Schedule service' },
  notifications: { title: 'Notifications', description: 'Review stock, warranty, maintenance, and return alerts.', columns: [['message', 'Notification'], ['type', 'Type'], ['createdAt', 'Received'], ['readAt', 'Read']] },
  activity: { title: 'Activity log', description: 'Review recorded changes and their actors.', columns: [['action', 'Action'], ['manager', 'Manager'], ['entityId', 'Record ID'], ['createdAt', 'Recorded']] },
} satisfies Record<string, { title: string; description: string; columns: Column[]; action?: string; label?: string }>
export type Resource = keyof typeof resources

type Field = { key: string; label: string; type?: 'number' | 'decimal' | 'email' | 'date'; options?: string[]; reference?: [string, string]; optional?: boolean; min?: number; max?: number }
type FormSpec = { title: string; fields: Field[] }
const field = (key: string, label: string, extra: Partial<Field> = {}): Field => ({ key, label, ...extra })
const reference = (key: string, label: string, list: string, display: string, optional = false) => field(key, label, { reference: [list, display], optional })
const itemFields = [
  field('name', 'Item name'), field('sku', 'SKU'), reference('categoryId', 'Category', 'categories', 'name'),
  field('reorderPoint', 'Reorder point', { type: 'number' }), field('unitCost', 'Unit cost', { type: 'decimal' }),
]
const assetFields = [
  field('tag', 'Asset tag'), reference('itemId', 'Catalog item', 'inventory', 'name'), reference('zoneId', 'Office zone', 'zones', 'name', true),
  field('serial', 'Serial number', { optional: true }), field('condition', 'Condition', { options: ['excellent', 'good', 'fair', 'poor'] }),
  field('status', 'Lifecycle status', { options: ['active', 'service', 'retired'] }),
  field('sceneSlot', 'Scene station (1–6)', { type: 'number', optional: true, min: 1, max: 6 }),
  field('model', '3D model', { options: ['monitor', 'laptop', 'chair', 'desk', 'locker'] }), field('warrantyUntil', 'Warranty expiration', { type: 'date', optional: true }),
]
const supplierFields = [field('name', 'Supplier name'), field('email', 'Email', { type: 'email' }), field('phone', 'Phone')]
const specs: Record<string, FormSpec> = {
  item: { title: 'Add inventory item', fields: itemFields },
  'edit-item': { title: 'Edit inventory item', fields: itemFields },
  'archive-item': { title: 'Archive inventory item', fields: [] },
  category: { title: 'Add category', fields: [field('name', 'Category name')] },
  zone: { title: 'Add office zone', fields: [field('name', 'Zone name'), field('floor', 'Floor name')] },
  asset: { title: 'Register asset', fields: assetFields },
  'edit-asset': { title: 'Edit asset', fields: assetFields },
  employee: { title: 'Add employee', fields: [field('name', 'Employee name'), field('email', 'Email', { type: 'email' }), field('department', 'Department')] },
  supplier: { title: 'Add supplier', fields: supplierFields },
  'edit-supplier': { title: 'Edit supplier', fields: supplierFields },
  adjust: { title: 'Record stock adjustment', fields: [reference('itemId', 'Inventory item', 'inventory', 'name'), field('quantity', 'Quantity change (positive or negative)', { type: 'number' }), field('reason', 'Reason')] },
  allocate: { title: 'Assign asset', fields: [reference('assetId', 'Asset', 'assets', 'tag'), reference('employeeId', 'Employee', 'employees', 'name'), field('dueOn', 'Expected return date', { type: 'date' })] },
  return: { title: 'Confirm asset return', fields: [] },
  order: { title: 'Create purchase order', fields: [field('number', 'Order number'), reference('supplierId', 'Supplier', 'suppliers', 'name'), field('currency', 'Currency (ISO code)')] },
  receive: { title: 'Receive order line', fields: [field('quantity', 'Quantity received', { type: 'number' })] },
  invoice: { title: 'Record invoice', fields: [field('reference', 'Invoice reference'), field('issuedOn', 'Invoice date', { type: 'date' }), field('amount', 'Invoice amount', { type: 'decimal' }), field('status', 'Payment status', { options: ['unpaid', 'paid'] })] },
  maintenance: { title: 'Schedule maintenance', fields: [reference('assetId', 'Asset', 'assets', 'tag'), field('title', 'Service title'), field('dueOn', 'Due date', { type: 'date' }), field('notes', 'Notes', { optional: true })] },
  'complete-maintenance': { title: 'Complete maintenance', fields: [field('cost', 'Final cost', { type: 'decimal' })] },
  profile: { title: 'Edit profile', fields: [field('name', 'Display name')] },
  'read-notification': { title: 'Mark notification as read', fields: [] },
}

export type OpenForm = (action: string, initial?: Row | Record<string, string>) => void

export function Sheet({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null)
  useEffect(() => { if (dialog && !dialog.open) dialog.showModal() }, [dialog])
  return <dialog ref={setDialog} className="sheet" onCancel={event => { event.preventDefault(); close() }}>
    <div className="sheet-head"><h2>{title}</h2><Button variant="ghost" className="icon-button" aria-label="Close panel" onClick={close}><X size={20} /></Button></div>
    {children}
  </dialog>
}

function ReferenceField({ spec, initial, revision }: { spec: Field; initial: unknown; revision: number }) {
  const [list, display] = spec.reference!
  const [offset, setOffset] = useState(0)
  const [picked, setPicked] = useState(String(initial || ''))
  const [options, setOptions] = useState<Row[]>([])
  const { data, loading, error } = useData<Row[]>(list + '?offset=' + offset, revision)
  useEffect(() => {
    if (data) setOptions(previous => [...new Map([...previous, ...data].map(row => [row.id, row])).values()])
  }, [data])
  return <div className="field"><label>{spec.label}<select aria-label={spec.label} name={spec.key} required={!spec.optional} value={picked} onChange={event => setPicked(event.target.value)}>
    <option value="">{loading ? 'Loading records…' : 'Select ' + spec.label.toLowerCase()}</option>
    {picked && !options.some(row => row.id === picked) && <option value={picked}>{picked}</option>}
    {options.map(row => <option key={row.id} value={row.id}>{String(row[display])}{row.sku ? ' · ' + row.sku : ''}</option>)}
  </select></label>
    {error && <small className="error">{error}</small>}
    {data?.length === 50 && <Button type="button" variant="ghost" onClick={() => setOffset(value => value + 50)}>Load more options</Button>}
    {!loading && !error && !options.length && <small className="muted">Create a record in {list} first.</small>}
  </div>
}

function FormField({ spec, initial, revision }: { spec: Field; initial: unknown; revision: number }) {
  if (spec.reference) return <ReferenceField spec={spec} initial={initial} revision={revision} />
  return <label className="field">{spec.label}{spec.options ? <select name={spec.key} defaultValue={String(initial ?? spec.options[0])}>
    {spec.options.map(value => <option key={value}>{value}</option>)}
  </select> : <input name={spec.key} defaultValue={String(initial ?? '')} required={!spec.optional}
    type={spec.type === 'decimal' ? 'text' : spec.type || 'text'}
    inputMode={spec.type === 'decimal' ? 'decimal' : undefined} pattern={spec.type === 'decimal' ? '\\d{1,12}(\\.\\d{1,2})?' : undefined}
    maxLength={spec.key === 'notes' ? 2000 : 160} step={spec.type === 'number' ? 1 : undefined}
    min={spec.min ?? (spec.type === 'number' && spec.key === 'reorderPoint' ? 0 : undefined)} max={spec.max} />}
  </label>
}

const orderFields = [reference('itemId', 'Inventory item', 'inventory', 'name'), field('quantity', 'Ordered quantity', { type: 'number' }), field('price', 'Unit price', { type: 'decimal' })]
function createRequestKey() {
  // Browser UUID generation requires HTTPS or localhost. Random bytes also work over LAN HTTP.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

export function CommandForm({ action, initial, csrf, revision, close, saved }: {
  action: string; initial: Record<string, unknown>; csrf: string; revision: number; close: () => void; saved: () => void
}) {
  const spec = specs[action]
  const [lines, setLines] = useState([0])
  const [nextLine, setNextLine] = useState(1)
  const tracksRequest = action === 'adjust' || action === 'receive'
  const [requestKey, setRequestKey] = useState(() => tracksRequest ? createRequestKey() : undefined)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    const data = new FormData(event.currentTarget)
    function collect(fields: Field[], prefix = '') {
      return Object.fromEntries(fields.map(({ key, type, optional }) => {
        const value = String(data.get(prefix + key) ?? '').trim()
        return [key, optional && !value && key !== 'notes' ? null : type === 'number' ? Number(value) : value]
      }))
    }
    const body: Record<string, unknown> = { ...initial, ...collect(spec.fields) }
    if (action === 'order') {
      body.currency = String(body.currency).toUpperCase()
      body.lines = lines.map(line => collect(orderFields, line + '-'))
    }
    if (tracksRequest) body.requestKey = requestKey
    try {
      await api('commands/' + action, { body, csrf })
      saved()
    } catch (error) {
      setError((error as Error).message)
      setBusy(false)
    }
  }
  return <Sheet title={spec.title} close={close}>
    <form className="command-form" onSubmit={submit} onChange={tracksRequest ? () => setRequestKey(createRequestKey()) : undefined}>
      {spec.fields.map(spec => <FormField key={spec.key} spec={spec} initial={initial[spec.key]} revision={revision} />)}
      {action === 'order' && <>
        {lines.map((line, index) => <fieldset key={line}><legend>Order line {index + 1}</legend>
          {orderFields.map(spec => <FormField key={spec.key} spec={{ ...spec, key: line + '-' + spec.key }} initial="" revision={revision} />)}
          {lines.length > 1 && <Button type="button" variant="ghost" onClick={() => setLines(values => values.filter(value => value !== line))}>Remove line</Button>}
        </fieldset>)}
        <Button type="button" variant="secondary" disabled={lines.length >= 100} onClick={() => { setLines(values => [...values, nextLine]); setNextLine(value => value + 1) }}><Plus size={16} /> Add order line</Button>
      </>}
      {action === 'allocate' && <p className="muted">Numbered office chairs also assign the matching laptop and locker. All three must be available or already assigned to this employee.</p>}
      {action === 'return' && <p className="muted">Returning a numbered office chair also returns its matching laptop and locker assigned to the same employee.</p>}
      {!spec.fields.length && <p>Confirm this change to the selected record.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions"><Button type="button" variant="secondary" onClick={close} disabled={busy}>Cancel</Button><Button disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button></div>
    </form>
  </Sheet>
}

function displayValue(row: Row, key: string) {
  const value = row[key]
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) return new Date(value).toLocaleString()
  if (['unitCost', 'cost', 'quantity', 'amount', 'price'].includes(key)) return number(String(value))
  return String(value)
}

export function Table({ columns, rows, select }: { columns: Column[]; rows: Row[]; select?: (row: Row) => void }) {
  if (!rows.length) return <div className="empty"><Box size={25} /><h3>No records found</h3><p>Records will appear here as they are added or match the selected filters.</p></div>
  return <div className="table-scroll"><table><thead><tr>{columns.map(([key, label]) => <th key={key} scope="col">{label}</th>)}</tr></thead>
    <tbody>{rows.map(row => <tr key={row.id}>{columns.map(([key], index) => <td key={key}>
      {!index && select ? <button className="table-link" onClick={() => select(row)}>{displayValue(row, key)}</button> :
        ['status', 'condition'].includes(key) ? <span className="pill">{displayValue(row, key)}</span> : displayValue(row, key)}
    </td>)}</tr>)}</tbody></table></div>
}

function PurchaseDetail({ row, revision, open }: { row: Row; revision: number; open: OpenForm }) {
  const result = useData<{ lines: Row[]; invoices: Row[] }>('purchases/' + row.id, revision)
  return <div className="record-section"><h3>Order lines</h3>
    {result.loading && <p>Loading purchase order…</p>}
    {result.error && <p className="error">{result.error}</p>}
    {result.data?.lines.map(line => <div className="detail-line" key={line.id}><div><strong>{line.item}</strong><small>{line.received} of {line.quantity} received · {row.currency} {line.price} each</small></div>
      {Number(line.received) < Number(line.quantity) && <Button variant="secondary" onClick={() => open('receive', { lineId: line.id })}>Receive</Button>}</div>)}
    <h3>Invoices</h3>
    {result.data && <Table columns={ [['reference', 'Reference'], ['issuedOn', 'Issued'], ['amount', 'Amount'], ['status', 'Status']] } rows={result.data.invoices} />}
    <Button variant="secondary" onClick={() => open('invoice', { orderId: row.id })}><Plus size={16} /> Record invoice</Button>
  </div>
}

function SupplierHistory({ row, revision }: { row: Row; revision: number }) {
  const [offset, setOffset] = useState(0)
  const result = useData<Row[]>('suppliers/' + row.id + '/purchases?offset=' + offset, revision)
  return <div className="record-section"><h3>Purchase history</h3>
    {result.loading && <p>Loading purchase history…</p>}
    {result.error && <p className="error">{result.error}</p>}
    {result.data && <Table columns={ [['number', 'Order'], ['status', 'Status'], ['currency', 'Currency'], ['createdAt', 'Recorded']] } rows={result.data} />}
    <Pagination offset={offset} count={result.data?.length ?? 0} setOffset={setOffset} />
  </div>
}

export function RecordDetails({ resource, row, open, close, revision }: { resource: Resource; row: Row; open: OpenForm; close: () => void; revision: number }) {
  const title = displayValue(row, resources[resource].columns[0][0])
  const [copyStatus, setCopyStatus] = useState('')
  async function copyId() {
    try { await navigator.clipboard.writeText(row.id); setCopyStatus('Record ID copied.') }
    catch { setCopyStatus(row.id) }
  }
  const subtype = /laptop/i.test(title) ? 'laptop' : /chair/i.test(title) ? 'chair' : /desk/i.test(title) ? 'desk' : /monitor|display/i.test(title) ? 'monitor' : undefined
  const preview = resource === 'assets' ? String(row.model) : resource === 'inventory' ? subtype : undefined
  const actions: [string, string][] = resource === 'assets' ? [['edit-asset', 'Edit asset']] : resource === 'inventory' ? [['edit-item', 'Edit item'], ['archive-item', 'Archive']] :
    resource === 'suppliers' ? [['edit-supplier', 'Edit supplier']] : resource === 'allocations' && !row.returnedAt ? [['return', 'Record return']] :
      resource === 'maintenance' && !row.completedAt ? [['complete-maintenance', 'Complete service']] :
        resource === 'notifications' && !row.readAt ? [['read-notification', 'Mark as read']] : []
  return <Sheet title={title} close={close}>
    {preview && <Suspense fallback={<p>Loading 3D preview…</p>}><ItemPreview kind={preview} /></Suspense>}
    <dl className="details">{[...resources[resource].columns, ...(
      resource === 'assets' ? [['floor', 'Floor'], ['sceneSlot', 'Scene station'], ['warrantyUntil', 'Warranty expires'], ['serial', 'Serial number']] : resource === 'activity' ? [['requestId', 'Request ID']] : []
    )].map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{displayValue(row, key)}</dd></div>)}</dl>
    <div className="record-id"><Button variant="ghost" onClick={() => void copyId()}>Copy record ID</Button>{copyStatus && <small role="status">{copyStatus}</small>}</div>
    {resource === 'purchases' && <PurchaseDetail row={row} revision={revision} open={open} />}
    {resource === 'suppliers' && <SupplierHistory row={row} revision={revision} />}
    {actions.length > 0 && <div className="form-actions">{actions.map(([action, label]) => <Button key={action} onClick={() => open(action, row)}>{label}</Button>)}</div>}
  </Sheet>
}

function Pagination({ offset, count, setOffset }: { offset: number; count: number; setOffset: (offset: number) => void }) {
  if (!offset && count < 50) return null
  return <div className="pagination"><Button variant="secondary" disabled={!offset} onClick={() => setOffset(offset - 50)}><ArrowLeft size={16} />Previous</Button>
    <span>Page {offset / 50 + 1}</span><Button variant="secondary" disabled={count < 50} onClick={() => setOffset(offset + 50)}>Next<ArrowRight size={16} /></Button></div>
}

export function RecordPage({ resource, revision, open, select }: {
  resource: Resource; revision: number; open: OpenForm; select: (row: Row) => void
}) {
  const config = resources[resource]
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const [offset, setOffset] = useState(0)
  const [retry, setRetry] = useState(0)
  const query = new URLSearchParams({ offset: String(offset), ...(resource === 'inventory' ? { q: search, filter } : {}) })
  const result = useData<Row[]>(resource + '?' + query, revision + retry)
  return <>
    <div className="page-heading"><div><h1>{config.title}</h1><p>{config.description}</p></div>
      <div className="heading-actions">
        {resource === 'inventory' && <Button variant="secondary" onClick={() => open('category')}>Add category</Button>}
        {resource === 'assets' && <Button variant="secondary" onClick={() => open('zone')}>Add zone</Button>}
        {resource === 'allocations' && <Button variant="secondary" onClick={() => open('employee')}>Add employee</Button>}
        {'action' in config && <Button onClick={() => open(config.action)}><Plus size={18} />{config.label}</Button>}
      </div>
    </div>
    <section className="panel records">
      {resource === 'inventory' && <div className="filters"><label className="search"><Search size={17} /><input aria-label="Search inventory" placeholder="Search by name, SKU or ID" value={search} onChange={event => { setOffset(0); setSearch(event.target.value) }} /></label>
        <select aria-label="Stock filter" value={filter} onChange={event => { setOffset(0); setFilter(event.target.value) }}>
          <option value="all">All stock levels</option><option value="available">In stock</option><option value="low">At reorder point</option><option value="out">Out of stock</option>
        </select></div>}
      {result.loading && <p className="panel-message" role="status">Loading records…</p>}
      {result.error && <div className="panel-message error" role="alert">{result.error} <Button variant="secondary" onClick={() => setRetry(value => value + 1)}>Retry</Button></div>}
      {result.data && <Table columns={config.columns} rows={result.data} select={select} />}
      <Pagination offset={offset} count={result.data?.length ?? 0} setOffset={setOffset} />
    </section>
  </>
}
