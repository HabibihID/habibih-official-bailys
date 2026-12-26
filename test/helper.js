import { FakeWaServer } from '@zapo-js/fake-server'
import { mkdtempSync } from 'node:fs'
import { Agent } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from 'node:tls'
import { Client } from '../dist/index.js'

export const BOT = '6281111111111'
export const USER = '6282222222222@s.whatsapp.net'
export const BOT_LID = '9001111111111@lid'
export const NEW = '6284444444444@s.whatsapp.net'
export const NEW_LID = '9004444444444@lid'
const LIDS = { [NEW]: NEW_LID, [`${BOT}@s.whatsapp.net`]: BOT_LID }

/** WhatsApp asli menjawab LID tiap nomor; server tiruan bawaan tidak, jadi ditambahkan di sini. */
const answerLids = server => server.registerIqHandler({ xmlns: 'usync', type: 'get', childTag: 'usync' }, iq => {
	const usync = iq.content.find(n => n.tag === 'usync')
	const asked = usync.content.find(n => n.tag === 'list').content.map(u => u.attrs.jid ?? `${Buffer.from(u.content.find(n => n.tag === 'contact').content).toString().replace('+', '')}@s.whatsapp.net`)
	return {
		tag: 'iq', attrs: { id: iq.attrs.id, from: 's.whatsapp.net', type: 'result' },
		content: [{ tag: 'usync', attrs: { sid: usync.attrs.sid, mode: 'query', last: 'true', index: '0' }, content: [{ tag: 'list', attrs: {}, content: asked.map(jid => ({
			tag: 'user', attrs: { jid }, content: [
				{ tag: 'contact', attrs: { type: 'in' } },
				{ tag: 'devices', attrs: {}, content: [{ tag: 'device-list', attrs: {}, content: [{ tag: 'device', attrs: { id: '0' } }] }] },
				...(LIDS[jid] ? [{ tag: 'lid', attrs: { val: LIDS[jid] } }] : [])
			]
		})) }] }]
	}
})
export const tmp = () => mkdtempSync(join(tmpdir(), 'habibih-test-'))
export const once = (client, event, ms = 15000) => new Promise((resolve, reject) => {
	const t = setTimeout(() => reject(new Error(`timeout menunggu ${event}`)), ms)
	client.once(event, (...a) => { clearTimeout(t); resolve(a.length > 1 ? a : a[0]) })
})

/** zapo selalu mengunduh dari host media WhatsApp asli; di tes koneksinya dibelokkan ke server tiruan. */
const localMedia = server => {
	const agent = new Agent()
	agent.createConnection = options => connect({ ...options, host: '127.0.0.1', port: Number(new URL(server.mediaUrl('/')).port), rejectUnauthorized: false })
	return agent
}

export const engineOptions = (engine, server) => engine === 'baileys'
	? { waWebSocketUrl: server.url, noiseCertificateRoot: server.noiseRootCa, fetchAgent: server.mediaProxyAgent, options: { agent: server.mediaProxyAgent } }
	: { chatSocketUrls: [server.url], testHooks: { noiseRootCa: server.noiseRootCa }, proxy: { mediaUpload: server.mediaProxyAgent, mediaDownload: localMedia(server) } }

/** Bot sungguhan yang tertaut ke server WhatsApp tiruan lewat QR. */
export const pairedBot = async (engine, options = {}, setup) => {
	const server = await FakeWaServer.start({ successNodeAttributes: { lid: BOT_LID } })
	answerLids(server)
	await setup?.(server)
	const sessionsDir = tmp()
	const errors = []
	const client = new Client({ engine, sessionsDir, printLogin: false, engineOptions: engineOptions(engine, server), ...options })
	client.on('error', (e, where) => errors.push([where, e]))
	const qrSeen = once(client, 'qr')
	const pipelineSeen = server.waitForAuthenticatedPipeline()
	await client.start()
	const first = await pipelineSeen
	const ready = once(client, 'ready', 30000)
	const next = server.waitForNextAuthenticatedPipeline(30000)
	await server.runPairing(first, { deviceJid: `${BOT}:1@s.whatsapp.net` }, async () => {
		const [, , identity, adv] = (await qrSeen).split(',')
		return { identityPublicKey: Buffer.from(identity, 'base64'), advSecretKey: Buffer.from(adv, 'base64') }
	})
	const pipeline = await next
	const me = await ready
	const peer = await server.createFakePeer({ jid: USER, displayName: 'Budi' }, pipeline)
	return { server, client, peer, pipeline, me, errors, sessionsDir, stop: async () => { await client.stop(); await server.stop() } }
}
