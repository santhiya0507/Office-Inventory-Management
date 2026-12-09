import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, Bell, MessageCirclePlus, PackageSearch, Send, Sparkles, Volume2, X } from 'lucide-react'
import { api } from './api'
import { Button } from './components/ui/button'

type Reply = { text: string; data?: unknown; page?: string; suggestions?: string[]; draft?: { id: string; action: string; expiresAt: string } }
type Turn = { id: number; query: string; reply?: Reply; error?: string }
const starters = [
  { title: 'Find an item', subtitle: 'Look up a stock count', icon: PackageSearch },
  { title: 'What needs attention?', subtitle: 'Check facility alerts', icon: Bell },
  { title: 'Summarize inventory', subtitle: 'Get a quick overview', icon: Sparkles },
]
const label = (value: string) => value.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ').replace(/^./, letter => letter.toUpperCase())
const hasDetails = (value: unknown) => value != null && (typeof value !== 'object' || Object.keys(value).length > 0)
const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window
function stopSpeaking() { if (canSpeak()) window.speechSynthesis.cancel() }
function speak(value: string) {
  stopSpeaking()
  const utterance = new SpeechSynthesisUtterance(value)
  const localVoice = window.speechSynthesis.getVoices().find(voice => voice.localService && voice.lang.startsWith('en'))
  if (localVoice) utterance.voice = localVoice
  else return
  window.speechSynthesis.speak(utterance)
}

function replyData(data: unknown): ReactNode {
  if (Array.isArray(data)) return data.length ? <ul>{data.map((value, index) => <li key={index}>{replyData(value)}</li>)}</ul> : <span className="muted">No records.</span>
  if (data && typeof data === 'object') return <dl className="reply-data">{Object.entries(data).filter(([key]) => key !== 'requestKey').map(([key, value]) =>
    <div key={key}><dt>{label(key)}</dt><dd>{replyData(value)}</dd></div>
  )}</dl>
  return data == null ? '—' : String(data)
}

function Avatar({ small = false, active = false }: { small?: boolean; active?: boolean }) {
  return <span className={`assistant-avatar${small ? ' avatar-small' : ''}${active ? ' avatar-active' : ''}`} aria-hidden="true"><Sparkles size={small ? 15 : 23} /></span>
}

export function FacilityAssistant({ visible, close, csrf, navigate, changed, name, pageName }: {
  visible: boolean; close: () => void; csrf: string; navigate: (page: string) => void; changed: () => void; name: string; pageName: (page: string) => string
}) {
  const [history, setHistory] = useState<Turn[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState<'reply' | 'save'>()
  const [saved, setSaved] = useState<Record<string, boolean>>({})
  const [confirmError, setConfirmError] = useState('')
  const [voiceAvailable, setVoiceAvailable] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLInputElement>(null)
  const nextId = useRef(0)
  const pending = useRef(false)
  const currentTurn = history.at(-1)

  useEffect(() => {
    if (!visible) return
    composer.current?.focus()
    return stopSpeaking
  }, [visible])
  useEffect(() => {
    if (!canSpeak()) return
    const loadVoices = () => setVoiceAvailable(window.speechSynthesis.getVoices().some(voice => voice.localService && voice.lang.startsWith('en')))
    loadVoices()
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices)
    return () => window.speechSynthesis.removeEventListener('voiceschanged', loadVoices)
  }, [])
  useEffect(() => { if (visible) end.current?.scrollIntoView({ block: 'nearest' }) }, [visible, currentTurn, busy, confirmError])

  async function send(value: string) {
    const query = value.trim()
    if (!query || pending.current) return
    pending.current = true
    const id = nextId.current++
    const context = history.filter(turn => turn.reply).slice(-6).map(turn => turn.query)
    setBusy('reply')
    setConfirmError('')
    setInput('')
    setHistory(rows => [...rows, { id, query }])
    try {
      const reply = await api<Reply>('assistant', { body: { message: query, history: context }, csrf })
      setHistory(rows => rows.map(turn => turn.id === id ? { ...turn, reply } : turn))
    } catch (error) {
      setHistory(rows => rows.map(turn => turn.id === id ? { ...turn, error: (error as Error).message } : turn))
    } finally { setBusy(undefined); pending.current = false }
  }
  async function confirm(draft: NonNullable<Reply['draft']>) {
    if (pending.current) return
    pending.current = true
    setBusy('save'); setConfirmError('')
    try {
      await api('assistant/drafts/' + draft.id + '/confirm', { body: {}, csrf })
      setSaved(previous => ({ ...previous, [draft.id]: true })); changed()
    } catch (error) { setConfirmError((error as Error).message) }
    finally { setBusy(undefined); pending.current = false }
  }
  function startOver() {
    if (pending.current) return
    stopSpeaking()
    setHistory([]); setSaved({}); setConfirmError(''); setInput('')
    composer.current?.focus()
  }

  if (!visible) return null
  return <section id="facility-assistant" className="assistant panel" aria-label="FacilityAI" onKeyDown={event => { if (event.key === 'Escape') close() }}>
    <header><Avatar active={!!busy} /><div><h2>FacilityAI</h2><p><span className="live-dot" /> Live workspace data</p></div>
      <div className="assistant-tools">
        <Button variant="ghost" className="icon-button" aria-label="New conversation" title="New conversation" disabled={!!busy || !history.length} onClick={startOver}><MessageCirclePlus size={19} /></Button>
        <Button variant="ghost" className="icon-button" aria-label="Close assistant" onClick={close}><X size={20} /></Button>
      </div>
    </header>
    <div className="conversation" role="log" aria-label="Conversation" aria-live="polite" aria-relevant="additions text">
      {!history.length && <div className="assistant-welcome"><Avatar /><h3>Hi, {name.trim().split(/\s+/)[0]}.</h3><p>What can I help you with around the office today?</p>
        <div className="assistant-starters">{starters.map(({ title, subtitle, icon: Icon }) =>
          <button key={title} type="button" onClick={() => void send(title)}><Icon size={19} /><span><strong>{title}</strong><small>{subtitle}</small></span><ArrowRight size={15} /></button>
        )}</div>
      </div>}
      {history.map(({ id, query, reply, error }) => <div key={id} className="chat-turn">
        <div className="user-message">{query}</div>
        {error && <div className="assistant-response"><Avatar small /><div className="reply"><p className="error">{error}</p>
          <Button variant="secondary" disabled={!!busy} onClick={() => void send(query)}>Retry</Button></div></div>}
        {reply && <div className="assistant-response"><Avatar small /><div className="reply">
          <div className="assistant-reply-text"><p>{reply.text}</p>{voiceAvailable && <Button variant="ghost" className="icon-button" aria-label="Read response aloud" title="Read response aloud" onClick={() => speak(reply.text)}><Volume2 size={16} /></Button>}</div>
          {hasDetails(reply.data) && (reply.draft ? <div className="assistant-draft-data">{replyData(reply.data)}</div> :
            <details className="assistant-details"><summary>{Array.isArray(reply.data) ? `See ${reply.data.length} matching ${reply.data.length === 1 ? 'record' : 'records'}` : 'View details'}</summary>{replyData(reply.data)}</details>)}
          {reply.page && <Button variant="secondary" onClick={() => { navigate(reply.page!); close() }}>Open {pageName(reply.page)}<ArrowRight size={15} /></Button>}
          {reply.draft && <><p className="muted">Draft expires at {new Date(reply.draft.expiresAt).toLocaleTimeString()}.</p>
            <Button disabled={!!busy || saved[reply.draft.id]} onClick={() => void confirm(reply.draft!)}>{saved[reply.draft.id] ? 'Saved' : 'Confirm and save'}</Button></>}
        </div></div>}
      </div>)}
      {!busy && currentTurn?.reply?.suggestions?.length ? <div className="suggestions">
        {currentTurn.reply.suggestions.map(query => <Button key={query} variant="secondary" onClick={() => void send(query)}>{query}</Button>)}
      </div> : null}
      {busy && <div className="assistant-response"><Avatar small active /><div className="assistant-typing" role="status">
        <span className="typing-dots" aria-hidden="true"><i /><i /><i /></span>{busy === 'save' ? 'Saving your changes' : 'Working on your request'}
      </div></div>}
      {confirmError && <p role="alert" className="error">{confirmError}</p>}
      <div ref={end} />
    </div>
    <form onSubmit={event => { event.preventDefault(); void send(input) }}>
      <input ref={composer} aria-label="Message FacilityAI" placeholder="Ask about your office…" value={input} maxLength={1500} onChange={event => setInput(event.target.value)} />
      <Button className="icon-button" disabled={!input.trim() || !!busy} aria-label="Send message"><Send size={17} /></Button>
    </form>
  </section>
}
