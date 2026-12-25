import { FakeWaServer, seedFakeMobilePrimary } from '@zapo-js/fake-server'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createStore, WaClient } from 'zapo-js'
import makeWASocket, { Client, initAuthCreds } from '../dist/index.js'
import { engineOptions, once, tmp } from './helper.js'

for (const engine of ['baileys', 'zapo']) test(`pairing code ${engine}: HP memasukkan kode, bot tersambung`, async () => {
	const server = await FakeWaServer.start({ tcp: true, sessionKey: ({ clientPayload }) => (clientPayload.kind === 'login' ? `${clientPayload.username}:${clientPayload.device ?? 0}` : 'baru') })
	const store = createStore({})
	const primary = await seedFakeMobilePrimary(store, 'hp', { phoneNumber: '6281234567890' })
	const phone = new WaClient({ store, sessionId: 'hp', mobileTransport: { deviceInfo: primary.deviceInfo, tcpUrl: server.tcpUrl }, testHooks: { noiseRootCa: server.noiseRootCa } }, { level: 'error', trace() {}, debug() {}, info() {}, warn() {}, error() {}, child() { return this } })
	await phone.connect()

	const client = new Client({ engine, phone: '+62 812-3456-7890', pairingCode: 'HAB1B1H1', sessionsDir: tmp(), printLogin: false, engineOptions: engineOptions(engine, server) })
	client.on('error', (e, w) => console.log('#', w, e?.message))
	const pipeline = new Promise(r => server.onAuthenticatedPipeline(p => p.clientPayload.kind === 'registration' && r(p)))
	const codeSeen = once(client, 'code')
	const ready = once(client, 'ready', 30000)
	await client.start()
	await server.offerCompanionPairing(await pipeline)
	const code = await codeSeen
	assert.equal(code, 'HAB1-B1H1')
	await phone.mobile.linkCompanionByCode(code.replace('-', ''))
	assert.equal((await ready).id, '6281234567890@s.whatsapp.net')
	await client.stop()
	await phone.disconnect()
	await server.stop()
})

test('makeWASocket pengganti langsung: fungsi asli ada, tombol lama diterima', async () => {
	const sock = makeWASocket({ auth: { creds: initAuthCreds(), keys: { get: async () => ({}), set: async () => {} } }, autoConnect: false })
	for (const fn of ['sendMessage', 'groupMetadata', 'requestPairingCode', 'relayMessage', 'newsletterFollow']) assert.equal(typeof sock[fn], 'function')
	await assert.rejects(sock.sendMessage('62@s.whatsapp.net', { text: 'x', buttons: [] }), /kosong/)
	await sock.destroy()
})

test('jaringan mati saat login: terus mencoba, tidak menyerah', async () => {
	const port = 45871
	const client = new Client({ sessionsDir: tmp(), printLogin: false, maxLoginRounds: 2, engineOptions: { waWebSocketUrl: `ws://127.0.0.1:${port}/ws/chat` } })
	const closes = []
	await new Promise((resolve, reject) => {
		client.on('close', info => {
			closes.push(info)
			if (!info.willReconnect) reject(new Error('menyerah'))
			if (closes.length === 3) resolve()
		})
		client.start()
	})
	await client.stop()
})

test('QR kedaluwarsa: diperbarui, lalu berhenti setelah maxLoginRounds', async () => {
	const server = await FakeWaServer.start()
	// WhatsApp asli tidak mengirim <success> ke perangkat yang belum tertaut; server tiruan iya, jadi ditahan.
	server.onPipeline(p => {
		const send = p.sendStanza.bind(p)
		p.sendStanza = node => (node.tag === 'success' ? Promise.resolve() : send(node))
	})
	server.onAuthenticatedPipeline(p => server.offerCompanionPairing(p))
	const client = new Client({ sessionsDir: tmp(), printLogin: false, maxLoginRounds: 2, engineOptions: { ...engineOptions('baileys', server), qrTimeout: 100 } })
	let qrs = 0
	client.on('qr', () => qrs++)
	await assert.rejects((await client.start()).waitReady(), /koneksi berhenti/)
	assert.equal(qrs, 12) // 6 QR per putaran × 2 putaran
	await client.stop()
	await server.stop()
})
