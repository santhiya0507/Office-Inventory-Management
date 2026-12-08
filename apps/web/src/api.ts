import { useEffect, useState } from 'react'

export type Session = { user: { id: string; email: string; name: string }; csrf: string }
export type Row = { id: string; [key: string]: string | number | boolean | null }
export type Summary = {
  inventory: { items: number; units: string; value: string; low: number }
  asset: { total: number; available: number; assigned: number }
  service: { upcoming: number }
  category: { name: string; units: string; value: string }[]
  purchases: { currency: string; value: string }[]
  stock: { inbound: string; outbound: string }
}
export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

export async function api<T>(path: string, options?: { body: unknown; csrf?: string }, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/v1/' + path, {
    signal,
    method: options ? 'POST' : 'GET',
    headers: options ? { 'Content-Type': 'application/json', ...(options.csrf ? { 'X-CSRF-Token': options.csrf } : {}) } : undefined,
    body: options ? JSON.stringify(options.body) : undefined,
  })
  const result = await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 401 && path !== 'auth/login' && path !== 'auth/me') window.dispatchEvent(new Event('office:signout'))
    throw new ApiError(result?.error ?? 'The office service is unavailable.', response.status)
  }
  return result as T
}

export function useData<T>(path: string | null, revision = 0): { data?: T; error?: string; loading: boolean } {
  const [state, setState] = useState<{ path: string | null; revision: number; data?: T; error?: string; loading: boolean }>({ path, revision, loading: !!path })
  useEffect(() => {
    if (!path) { setState({ path, revision, loading: false }); return }
    const abort = new AbortController()
    setState({ path, revision, loading: true })
    api<T>(path, undefined, abort.signal).then(data => {
      if (!abort.signal.aborted) setState({ path, revision, data, loading: false })
    }).catch(error => {
      if (!abort.signal.aborted) setState({ path, revision, error: error.message, loading: false })
    })
    return () => abort.abort()
  }, [path, revision])
  return state.path === path && state.revision === revision ? state : { loading: !!path }
}

export const number = (value: string | number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(Number(value))
