import type { IncomingMessage, ServerResponse } from 'node:http'
import app from '../apps/api/src/server'
import { officeRequestUrl } from '../apps/api/src/vercel-route.mjs'

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const path = officeRequestUrl(req.url || '/')
  if (!path) {
    res.statusCode = 404
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ error: 'Endpoint not found.' }))
    return
  }
  req.url = path
  return app(req, res)
}
