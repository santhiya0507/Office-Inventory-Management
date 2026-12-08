import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { Activity, ArrowDown, ArrowLeftRight, ArrowRight, Bell, Boxes, Building2, ChartNoAxesColumnIncreasing, ChevronRight, CircleHelp, ClipboardList, Command, Download, LayoutGrid, LogOut, Menu, Package, Settings, Sparkles, TriangleAlert, Truck, Users, Wrench } from 'lucide-react'
import { api, ApiError, number, type Row, type Session, type Summary, useData } from './api'
import { Button } from './components/ui/button'
import { FacilityAssistant } from './facility-assistant'
import { CommandForm, RecordDetails, RecordPage, Table, type OpenForm, type Resource } from './records'
import '@fontsource-variable/instrument-sans'
import './styles.css'

const OfficeScene = lazy(() => import('./scene').then(module => ({ default: module.OfficeScene })))
const links = [
  { key: 'dashboard', name: 'Overview', icon: LayoutGrid },
  { key: 'inventory', name: 'Inventory', icon: Package },
  { key: 'assets', name: 'Assets', icon: Boxes },
  { key: 'stock', name: 'Stock movements', icon: ArrowLeftRight },
  { key: 'allocations', name: 'Allocations', icon: Users },
  { key: 'suppliers', name: 'Suppliers', icon: Truck },
  { key: 'purchases', name: 'Purchases', icon: ClipboardList },
  { key: 'maintenance', name: 'Maintenance', icon: Wrench },
  { key: 'reports', name: 'Reports', icon: ChartNoAxesColumnIncreasing },
  { key: 'notifications', name: 'Notifications', icon: Bell },
  { key: 'activity', name: 'Activity log', icon: Activity },
  { key: 'settings', name: 'Settings', icon: Settings },
] as const
type Page = typeof links[number]['key']
const pageFromUrl = () => links.find(link => '/' + link.key === window.location.pathname)?.key ?? 'dashboard'
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(word => word[0]?.toUpperCase()).join('')

function Brand() {
  return <div className="brand"><div className="brand-icon"><Building2 size={22} /></div><div><strong>Office Inventory</strong><small>Facility workspace</small></div></div>
}

function Login({ ready }: { ready: (session: Session) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      ready(await api<Session>('auth/login', { body: Object.fromEntries(values) }))
    } catch (error) {
      setError((error as Error).message)
      setBusy(false)
    }
  }
  return <main className="login-layout">
    <div className="login-visual">
      <Brand />
      <div className="login-intro"><div className="eyebrow"><span className="live-dot" /> FACILITY OPERATIONS</div>
        <h1>See what’s in<br />your workspace.</h1><p>Manage office stock, equipment, purchasing, and maintenance from a single workspace.</p>
      </div>
      <div className="login-scene"><Suspense fallback={null}><OfficeScene assets={[]} select={() => {}} /></Suspense></div>
    </div>
    <section className="login-form"><div>
      <div className="eyebrow">FACILITY MANAGER</div><h2>Sign in</h2>
      <p>Use your Facility Manager account to open the workspace.</p>
      <form onSubmit={submit}>
        <label className="field">Email address<input name="email" type="email" autoComplete="username" placeholder="name@company.com" required /></label>
        <label className="field">Password<input name="password" type="password" autoComplete="current-password" required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <Button disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}<ArrowRight size={17} /></Button>
      </form>
    </div></section>
  </main>
}

function Dashboard({ revision, navigate, inspect }: { revision: number; navigate: (page: Page) => void; inspect: (asset: Row) => void }) {
  const totals = useData<Summary>('summary', revision)
  const zones = useData<Row[]>('scene/zones', revision)
  const [zoneChoice, setZoneChoice] = useState('')
  // VENUS_DEFAULT_ZONE: choose the actual Venus zone unless the manager selects another.
  const zone = zones.data?.find(row => row.id === zoneChoice) ?? zones.data?.find(row => String(row.name).trim().toLowerCase() === 'venus' && String(row.floor).trim().toLowerCase() === '3rd floor') ?? zones.data?.[0]
  const assets = useData<Row[]>(zone ? 'scene/workstations?zoneId=' + encodeURIComponent(zone.id) : null, revision)
  const stock = useData<Row[]>('inventory?filter=low', revision)
  const cards = [
    { label: 'Inventory items', number: totals.data?.inventory.items, icon: Package, tone: 'blue', page: 'inventory' },
    { label: 'Available assets', number: totals.data?.asset.available, icon: Boxes, tone: 'teal', page: 'assets' },
    { label: 'Assigned assets', number: totals.data?.asset.assigned, icon: Users, tone: 'purple', page: 'allocations' },
    { label: 'Low-stock items', number: totals.data?.inventory.low, icon: TriangleAlert, tone: 'amber', page: 'inventory' },
  ] as const
  return <>
    <div className="page-heading"><div><h1>Workspace overview</h1><p>Monitor inventory, equipment, and service across your office.</p></div>
      <Button variant="secondary" onClick={() => navigate('inventory')}>View inventory <ArrowRight size={17} /></Button>
    </div>
    {totals.error && <p role="alert" className="error">{totals.error}</p>}
    <div className="metrics">{cards.map(card => <button className="metric panel" key={card.label} onClick={() => navigate(card.page)}>
      <span className={'metric-icon ' + card.tone}><card.icon size={18} /></span><span>{card.label}<strong>{card.number === undefined ? '—' : number(card.number)}</strong></span>
      <ChevronRight className="metric-arrow" size={17} />
    </button>)}</div>
    {assets.error && <p role="alert" className="error">3D assignment data: {assets.error}. Check that the updated API is running.</p>}
    {assets.loading && zone && <p className="muted">Loading assignment records for {String(zone.name)}…</p>}
    <div className="workspace-grid">
      <Suspense fallback={<div className="panel panel-message">Loading office scene…</div>}><OfficeScene assets={assets.data ?? []} label={zone ? String(zone.floor) + ' · ' + zone.name : 'Office floor'} select={inspect}
        zoneControl={zones.data && zones.data.length > 1 && <select className="zone-select" aria-label="Office zone" value={zone?.id ?? ''} onChange={event => setZoneChoice(event.target.value)}>
          {zones.data.map(zone => <option key={zone.id} value={zone.id}>{zone.floor} · {zone.name} ({zone.mappedAssets} mapped)</option>)}
        </select>} /></Suspense>
      <div className="workspace-aside">
        <section className="panel attention"><header><div className="metric-icon amber"><TriangleAlert size={19} /></div><div><h2>Needs attention</h2><p>Stock and maintenance</p></div></header>
          <button onClick={() => navigate('inventory')}><span>At or below reorder point</span><strong>{totals.data?.inventory.low ?? '—'}</strong><ChevronRight size={16} /></button>
          <button onClick={() => navigate('maintenance')}><span>Maintenance due</span><strong>{totals.data?.service.upcoming ?? '—'}</strong><ChevronRight size={16} /></button>
        </section>
        <section className="panel attention"><header><div className="metric-icon blue"><Package size={19} /></div><div><h2>Low-stock watch</h2><p>Current inventory balances</p></div></header>
          {stock.loading && <p className="panel-message">Checking stock…</p>}
          {stock.error && <p className="panel-message error">{stock.error}</p>}
          {stock.data?.length === 0 && <p className="panel-message muted">No items are below their reorder levels.</p>}
          {stock.data?.slice(0, 5).map(row => <button key={row.id} onClick={() => navigate('inventory')}><span>{row.name}</span><strong>{row.quantity}</strong><ChevronRight size={16} /></button>)}
        </section>
        {zones.error && <p role="alert" className="error">{zones.error}</p>}
        {assets.error && <p role="alert" className="error">{assets.error}</p>}
      </div>
    </div>
  </>
}

function csvCell(value: string) {
  const safe = /^[\s]*[=+@-]/.test(value) && !/^-?\d+(\.\d+)?$/.test(value) ? "'" + value : value
  return '"' + safe.replaceAll('"', '""') + '"'
}
function Reports({ revision }: { revision: number }) {
  const report = useData<Summary>('summary', revision)
  const [measure, setMeasure] = useState<'units' | 'value'>('units')
  const [category, setCategory] = useState('')
  const data = report.data
  const categories = data?.category.filter(row => !category || row.name === category) ?? []
  const max = Math.max(1, ...categories.map(row => Number(row[measure])))
  function exportCsv() {
    if (!data) return
    const csv = [['Category', 'Units', 'Recorded stock value'], ...categories.map(row => [row.name, row.units, row.value])]
      .map(row => row.map(csvCell).join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'inventory-by-category.csv'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <><div className="page-heading"><div><h1>Reports</h1><p>Live inventory, purchasing, and stock activity.</p></div>
    <Button variant="secondary" disabled={!data} onClick={exportCsv}><Download size={17} /> Export inventory CSV</Button></div>
    {report.loading && <p role="status">Loading reports…</p>}{report.error && <p className="error">{report.error}</p>}
    {data && <>
      <div className="metrics">
        <div className="metric panel"><span>Physical stock units<strong>{number(data.inventory.units)}</strong></span></div>
        <div className="metric panel"><span>Recorded stock value<strong>{number(data.inventory.value)}</strong></span></div>
        <div className="metric panel"><span>Inbound · 30 days<strong>{number(data.stock.inbound)}</strong></span></div>
        <div className="metric panel"><span>Outbound · 30 days<strong>{number(data.stock.outbound)}</strong></span></div>
      </div>
      <div className="workspace-grid"><section className="panel report-panel"><header><div><h2>Inventory by category</h2><p>Recorded value uses catalog unit cost.</p></div>
        <div className="chart-filters"><select aria-label="Report category" value={category} onChange={event => setCategory(event.target.value)}><option value="">All categories</option>{data.category.map(row => <option key={row.name}>{row.name}</option>)}</select>
        <select aria-label="Chart measure" value={measure} onChange={event => setMeasure(event.target.value as 'units' | 'value')}><option value="units">Units</option><option value="value">Recorded value</option></select></div></header>
        {categories.length ? categories.map(row => <div className="chart-row" key={row.name}>
          <div><span>{row.name}</span><strong>{number(row[measure])}</strong></div><div className="chart-track"><div style={{ width: Number(row[measure]) / max * 100 + '%' }} /></div>
        </div>) : <p className="muted">Add inventory categories to populate the chart.</p>}
      </section><section className="panel report-panel"><h2>Purchase commitments</h2><p>Order totals grouped by currency.</p>
        <Table columns={ [['currency', 'Currency'], ['value', 'Total']] } rows={data.purchases.map(row => ({ id: row.currency, ...row }))} />
      </section></div>
      <div className="report-secondary">
        <section className="panel report-panel"><h2>Asset allocation</h2><dl className="details">
          <div><dt>Assigned</dt><dd>{number(data.asset.assigned)}</dd></div>
          <div><dt>Available</dt><dd>{number(data.asset.available)}</dd></div>
        </dl></section>
        <section className="panel report-panel"><h2>Maintenance</h2><dl className="details">
          <div><dt>Open work overdue or due within 30 days</dt><dd>{number(data.service.upcoming)}</dd></div>
        </dl></section>
      </div>
    </>}
  </>
}

function Workspace({ session, signout, refresh }: { session: Session; signout: () => void; refresh: () => void }) {
  const [page, setPage] = useState<Page>(pageFromUrl)
  const [revision, setRevision] = useState(0)
  const [mobile, setMobile] = useState(false)
  const [chat, setChat] = useState(false)
  const [form, setForm] = useState<{ action: string; initial: Record<string, unknown> }>()
  const [selected, setSelected] = useState<{ resource: Resource; row: Row }>()
  const [toast, setToast] = useState('')
  const notify = (message: string) => setToast(message)
  const changed = () => setRevision(value => value + 1)
  useEffect(() => {
    const listener = () => { setPage(pageFromUrl()); setSelected(undefined); setForm(undefined) }
    window.addEventListener('popstate', listener)
    return () => window.removeEventListener('popstate', listener)
  }, [])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 4200)
    return () => window.clearTimeout(timer)
  }, [toast])
  function navigate(next: Page) {
    if (page !== next) window.history.pushState(null, '', '/' + next)
    setPage(next); setMobile(false); setSelected(undefined); setForm(undefined)
    window.scrollTo(0, 0)
  }
  const open: OpenForm = (action, initial = {}) => setForm({ action, initial })
  async function logout() {
    try { await api('auth/logout', { body: {}, csrf: session.csrf }); signout() }
    catch (error) { notify((error as Error).message) }
  }
  function finished() {
    if (form?.action === 'profile') refresh()
    if (!['receive', 'invoice'].includes(form?.action ?? '')) setSelected(undefined)
    setForm(undefined); changed(); notify('Changes saved.')
  }
  const nav = (group: typeof links[number][]) => group.map(link => <a key={link.key} href={'/' + link.key}
    aria-current={page === link.key ? 'page' : undefined} className={page === link.key ? 'nav-active' : ''}
    onClick={event => { if (!(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) { event.preventDefault(); navigate(link.key) } }}>
    <link.icon size={18} /><span>{link.name}</span>{page === link.key && <span className="nav-dot" />}</a>)
  return <div className="shell">
    {mobile && <button className="mobile-backdrop" aria-label="Close navigation" onClick={() => setMobile(false)} />}
    <aside className={'sidebar' + (mobile ? ' sidebar-open' : '')}><Brand />
      <nav aria-label="Workspace navigation"><div className="nav-heading">WORKSPACE</div>{nav(links.slice(0, 9))}
        <div className="nav-heading">MANAGEMENT</div>{nav(links.slice(9))}
      </nav>
      <button className="sidebar-user" onClick={() => navigate('settings')}><span className="avatar">{initials(session.user.name)}</span><span><strong>{session.user.name}</strong><small>Facility Manager</small></span><ChevronRight size={16} /></button>
    </aside>
    <div className="content-shell">
      <header className="topbar"><div className="breadcrumbs">
        <Button variant="ghost" className="icon-button mobile-nav" aria-label="Open navigation" onClick={() => setMobile(true)}><Menu size={21} /></Button>
        <span className="crumb-root"><Command size={16} /> Workspace</span><ChevronRight size={14} className="crumb-root" /><strong>{links.find(link => link.key === page)?.name}</strong>
      </div><div className="top-actions"><Button variant="ghost" className="icon-button" aria-label="Notifications" onClick={() => navigate('notifications')}><Bell size={19} /></Button>
        <button className="avatar" aria-label="Account settings" onClick={() => navigate('settings')}>{initials(session.user.name)}</button></div></header>
      <main className="content">
        {page === 'dashboard' ? <Dashboard revision={revision} navigate={navigate} inspect={row => setSelected({ resource: 'assets', row })} /> :
          page === 'reports' ? <Reports revision={revision} /> :
          page === 'settings' ? <><div className="page-heading"><div><h1>Settings</h1><p>Manage your Facility Manager profile and session.</p></div></div>
            <section className="panel profile"><div className="profile-title"><span className="avatar">{initials(session.user.name)}</span><div><h2>{session.user.name}</h2><p>Facility Manager</p></div></div>
              <dl className="details"><div><dt>Email</dt><dd>{session.user.email}</dd></div><div><dt>Role</dt><dd>Facility Manager</dd></div></dl>
              <div className="heading-actions"><Button onClick={() => open('profile', { name: session.user.name })}>Edit profile</Button><Button variant="secondary" onClick={() => void logout()}><LogOut size={17} />Sign out</Button></div>
            </section></> : <RecordPage key={page} resource={page} revision={revision} open={open} select={row => setSelected({ resource: page, row })} />}
      </main>
    </div>
    {selected && !form && <RecordDetails {...selected} revision={revision} open={open} close={() => setSelected(undefined)} />}
    {form && <CommandForm key={form.action} {...form} csrf={session.csrf} revision={revision} close={() => setForm(undefined)} saved={finished} />}
    {toast && <div className="toast" role="status">{toast}</div>}
    <FacilityAssistant visible={chat && !form && !selected} close={() => setChat(false)} csrf={session.csrf} changed={changed} name={session.user.name}
      pageName={key => links.find(link => link.key === key)?.name ?? 'workspace'}
      navigate={key => { const target = links.find(link => link.key === key); if (target) navigate(target.key) }} />
    {!form && !selected && <Button className="assistant-button" aria-expanded={chat} aria-controls={chat ? "facility-assistant" : undefined} onClick={() => setChat(value => !value)}>{chat ? <ArrowDown size={19} /> : <Sparkles size={19} />} FacilityAI</Button>}
  </div>
}

function App() {
  const [session, setSession] = useState<Session | null>()
  const [error, setError] = useState('')
  function refresh() {
    setError('')
    api<Session>('auth/me').then(setSession).catch(error => {
      if (error instanceof ApiError && error.status === 401) setSession(null)
      else setError((error as Error).message)
    })
  }
  useEffect(() => {
    refresh()
    const clear = () => setSession(null)
    window.addEventListener('office:signout', clear)
    return () => window.removeEventListener('office:signout', clear)
  }, [])
  if (error) return <main className="startup"><CircleHelp size={30} /><p className="error">{error}</p><Button onClick={refresh}>Retry</Button></main>
  if (session === undefined) return <main className="startup" role="status"><Brand /><p>Checking session…</p></main>
  return session ? <Workspace session={session} signout={() => setSession(null)} refresh={refresh} /> : <Login ready={setSession} />
}

createRoot(document.getElementById('root')!).render(<App />)
