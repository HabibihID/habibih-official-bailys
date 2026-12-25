import { Client, crashGuard } from 'habibih-official-bailys'
import { antiCall, antiLink, consoleLog, welcome } from 'habibih-official-bailys/plugins'
import config from './config.js'
import { groupSettings } from './db.js'

crashGuard()

const client = new Client({
	session: 'main',
	owner: config.owner,
	prefix: config.prefix,
	self: config.self,
	phone: config.phone || undefined,
	pairingCode: config.pairingCode || undefined,
	proxy: config.proxy || undefined
	// engine: 'zapo',   // butuh: npm i zapo-js @zapo-js/store-sqlite better-sqlite3
})

client.plugin(
	consoleLog({ title: config.botName, ...config.log }),
	antiCall(),
	antiLink({ enabled: chat => groupSettings(chat).antilink }),
	welcome({ enabled: chat => groupSettings(chat).welcome })
)

// File di folder plugins langsung dimuat ulang tiap disimpan, tanpa restart.
await client.loadCommands('./plugins', { watch: true })
await client.start()

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => client.stop().finally(() => process.exit(0)))
