import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { connectionOptions } from '../packages/db/src/connection.mjs'
import { officeRequestUrl } from '../apps/api/src/vercel-route.mjs'

test('Neon enables verified TLS and channel binding', () => {
  const config = connectionOptions('postgresql://test:example@ep-test-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require')
  assert.equal(new URL(config.connectionString).searchParams.get('sslmode'), 'verify-full')
  assert.equal(config.enableChannelBinding, true)
})
test('local PostgreSQL is not forced to use TLS', () => {
  const config = connectionOptions('postgresql://test:example@127.0.0.1:5432/office')
  assert.equal(new URL(config.connectionString).searchParams.has('sslmode'), false)
  assert.equal(config.enableChannelBinding, false)
})
test('missing and placeholder credentials fail without exposing secrets', () => {
  assert.throws(() => connectionOptions(undefined), /Configure DATABASE_URL/)
  assert.throws(() => connectionOptions('postgresql://owner:YOUR_NEW_PASSWORD@YOUR_NEON_HOST/neondb'), /Configure DATABASE_URL/)
})
test('original and rewritten API URLs preserve routes and query data', () => {
  assert.equal(officeRequestUrl('/api/v1/health'), '/api/v1/health')
  assert.equal(officeRequestUrl('/api/index?__office_path=auth%2Fme'), '/api/v1/auth/me')
  assert.equal(officeRequestUrl('/api/index?__office_path=inventory&q=black+chair&offset=5'), '/api/v1/inventory?q=black+chair&offset=5')
  assert.equal(officeRequestUrl('/api/v1/commands/asset-create?__office_path=other'), '/api/v1/commands/asset-create')
  assert.equal(officeRequestUrl('/api/index?__office_path=..%2Fprivate'), null)
  assert.equal(officeRequestUrl('/api/index'), null)
})
test('Vercel configuration builds Vite and forwards API routes', () => {
  const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'))
  assert.equal(config.outputDirectory, 'dist')
  assert.equal(config.rewrites[0].source, '/api/v1/:path*')
  assert.equal(config.rewrites[0].destination, '/api/index?__office_path=:path*')
})
