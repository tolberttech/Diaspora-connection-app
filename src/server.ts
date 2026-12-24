import { serve } from '@hono/node-server'
import { app } from './app.ts'
import { config } from './config.ts'
import { sqlite } from './db.ts'

const server = serve({ fetch: app.fetch, port: config.port }, (i) => console.log(`${config.appName} is running at ${config.publicUrl} (port ${i.port})`))
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => { sqlite.close(); process.exit(0) })
    setTimeout(() => process.exit(0), 5000).unref()
  })
}
