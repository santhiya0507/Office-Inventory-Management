// Vercel may deliver the original URL or the internal rewrite destination.
// Preserve API path, HTTP method, body and original query parameters.
export function officeRequestUrl(input) {
  const url = new URL(input, 'http://office.internal')
  const route = url.searchParams.get('__office_path')
  url.searchParams.delete('__office_path')
  if (url.pathname.startsWith('/api/v1/')) {
    return url.pathname + url.search
  }
  if (!['/api/index', '/api/index.ts', '/api', '/api/'].includes(url.pathname) || !route) return null
  const clean = route.replace(/^\/+/, '')
  if (!clean || clean.split('/').some(segment => !segment || segment === '.' || segment === '..' || !/^[A-Za-z0-9_-]+$/.test(segment))) return null
  return '/api/v1/' + clean + url.search
}
