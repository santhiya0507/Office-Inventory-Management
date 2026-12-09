
import app from './server.js'

const port = Number(process.env.PORT || 3001)
const host = process.env.BIND_HOST || '127.0.0.1'

app.listen(port, host, () => {
  console.log(`Office API listening on port ${port}`)
})
