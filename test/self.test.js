import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { sleep } from '../dist/index.js'
import { BOT, pairedBot, USER } from './helper.js'

const SELF = `${BOT}@s.whatsapp.net`

/** HP pemilik nomor: pesannya sampai ke bot sebagai pesan dari nomor sendiri untuk chat `recipient`. */
const ownPhone = async ({ server, pipeline }) => {
	let recipient = SELF
	const wire = new Proxy(pipeline, {
		get: (target, name) => {
			if (name === 'sendStanza') return node => target.sendStanza(node.tag === 'message' ? { ...node, attrs: { ...node.attrs, recipient } } : node)
			const value = target[name]
			return typeof value === 'function' ? value.bind(target) : value
		}
	})
	const phone = await server.createFakePeer({ jid: SELF, displayName: 'Saya' }, wire)
	return {
		type: (text, { to = SELF, id } = {}) => {
			recipient = to
			return phone.sendMessage({ deviceSentMessage: { destinationJid: to, message: { conversation: text } } }, { id })
		}
	}
}

for (const engine of ['baileys', 'zapo']) for (const self of [true, false]) describe(`mesin ${engine}, self: ${self}`, () => {
	let bot, phone
	const handled = []
	const waitHandled = async count => {
		for (let i = 0; i < 100 && handled.length < count; i++) await sleep(50)
		// Beri waktu supaya command berlebih (loop) sempat ketahuan.
		await sleep(700)
		return handled.splice(0)
	}

	before(async () => {
		bot = await pairedBot(engine, { self })
		phone = await ownPhone(bot)
		bot.client.command('ping', m => { handled.push(`ping ${m.chat}`); return m.reply('pong') })
		bot.client.command('echo', m => { handled.push('echo'); return m.reply(m.query) })
		bot.client.command('khusus', { owner: true }, () => { handled.push('khusus') })
	})
	after(() => bot.stop())

	test('command dari chat diri sendiri dan dari nomor sendiri di chat orang lain', async () => {
		await phone.type('.ping')
		await phone.type('.ping', { to: USER })
		assert.deepEqual(await waitHandled(self ? 2 : 0), self ? [`ping ${SELF}`, `ping ${USER}`] : [])
	})

	test('nomor sendiri dianggap owner', async () => {
		await phone.type('.khusus')
		assert.deepEqual(await waitHandled(self ? 1 : 0), self ? ['khusus'] : [])
	})

	test('balasan bot yang dipantulkan WhatsApp tidak dijalankan sebagai command', { skip: !self }, async () => {
		// Pantulan tiba saat pengiriman masih berjalan: keadaan paling rawan loop.
		const { engine: connection } = bot.client
		const send = connection.send.bind(connection)
		connection.send = async (jid, content, options) => {
			connection.emit('message', { key: { remoteJid: jid, id: options.messageId, fromMe: true }, message: { conversation: content.text }, messageTimestamp: Math.floor(Date.now() / 1000) })
			return send(jid, content, options)
		}
		await phone.type('.echo .echo .ping')
		const seen = await waitHandled(1)
		connection.send = send
		assert.deepEqual(seen, ['echo'])
	})
})
