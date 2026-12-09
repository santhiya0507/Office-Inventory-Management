// Shared PostgreSQL configuration: local PostgreSQL and Neon use the same driver.
// Never log the connection string; it includes the database password.
export function connectionOptions(value, variable = 'DATABASE_URL') {
  if (!value || value.includes('YOUR_NEW_PASSWORD') || value.includes('YOUR_NEON_HOST')) {
    throw new Error(`Configure ${variable} with your PostgreSQL connection string.`)
  }
  let url
  try { url = new URL(value) } catch { throw new Error(`${variable} must be a valid PostgreSQL URL.`) }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error(`${variable} must use postgres:// or postgresql://.`)
  }
  const hostname = url.hostname.toLowerCase()
  const neon = hostname.endsWith('.neon.tech') || hostname.endsWith('.neon.com')
  if (neon) {
    // Use certificate and hostname verification, not rejectUnauthorized:false.
    url.searchParams.set('sslmode', 'verify-full')
  }
  return {
    connectionString: url.toString(),
    enableChannelBinding: neon || url.searchParams.get('channel_binding') === 'require',
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 10000,
    max: process.env.VERCEL === '1' ? 3 : 10,
    allowExitOnIdle: true,
  }
}
