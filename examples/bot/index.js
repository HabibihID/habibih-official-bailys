import { Client, crashGuard } from 'habibih-official-bailys'
import { antiCall, antiLink, welcome } from 'habibih-official-bailys/plugins'
import config from './config.js'
import { groupSettings } from './db.js'

crashGuard()

const client = new Client({
	session: 'main',
	owner: config.owner,
	prefix: config.prefix,
	phone: config.phone || undefined,
	pairingCode: config.pairingCode || undefined,
	proxy: config.proxy || undefined
	// engine: 'zapo',   // butuh: npm i zapo-js @zapo-js/store-sqlite better-sqlite3
})

client.on('ready', me => console.log(`Bot aktif sebagai ${me.id}`))
client.on('close', ({ reason, willReconnect }) => console.log(`Koneksi putus (${reason})${willReconnect ? ', menyambung ulang…' : ''}`))
client.on('logout', () => console.log('Bot dikeluarkan dari HP. Jalankan npm start lagi untuk login ulang.'))
client.on('error', (error, where) => console.error(`[${where}]`, error))
client.on('message', m => console.log(`${m.isGroup ? '[grup] ' : ''}${m.name}: ${m.text || `(${m.type})`}`))

client.plugin(
	antiCall(),
	antiLink({ enabled: chat => groupSettings(chat).antilink }),
	welcome({ enabled: chat => groupSettings(chat).welcome })
)

// File di folder plugins langsung dimuat ulang tiap disimpan, tanpa restart.
console.log(`${await client.loadCommands('./plugins', { watch: true })} file plugin dimuat`)
await client.start()

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => client.stop().finally(() => process.exit(0)))
