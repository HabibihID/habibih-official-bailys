import { buildIqResult } from '@zapo-js/fake-server'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { after, before, describe, test } from 'node:test'
import sharp from 'sharp'
import { sleep } from '../dist/index.js'
import { BOT, BOT_LID, once, pairedBot, USER } from './helper.js'

const GROUP = '120363000000000001@g.us'
const MEMBERS = ['6283333333333@s.whatsapp.net', '6284444444444@s.whatsapp.net']
const INVITE = 'https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv'
const photo = await sharp({ create: { width: 96, height: 96, channels: 3, background: '#06c' } }).jpeg().toBuffer()
const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#0a0' } }).png().toBuffer()

for (const engine of ['baileys', 'zapo']) describe(`mesin ${engine}`, () => {
	let bot, client, peer, photoServer
	const now = Math.floor(Date.now() / 1000)
	const receive = async action => (await Promise.all([peer.expectMessage({ timeoutMs: 10000 }), action()]))[0].message
	const pushReceipt = (id, attrs = {}) => bot.pipeline.sendStanza({ tag: 'receipt', attrs: { id, from: USER, t: String(now), ...attrs } })
	/** Balas query GraphQL WhatsApp sesuai isi yang sedang dites. */
	let graphql = {}
	const notify = (op_name, data) => bot.pipeline.sendStanza({
		tag: 'notification', attrs: { id: `N${Math.random()}`, from: 's.whatsapp.net', type: 'mex', t: String(now) },
		content: [{ tag: 'update', attrs: { op_name }, content: Buffer.from(JSON.stringify({ data })) }]
	})

	before(async () => {
		bot = await pairedBot(engine)
		;({ client, peer } = bot)
		// Baileys baru bisa mengirim ke lawan chat tiruan setelah sesi enkripsinya terbentuk.
		const greeted = once(client, 'message')
		await peer.sendConversation('hai')
		await greeted
		bot.server.registerIqHandler({ xmlns: 'w:mex' }, iq => ({ ...buildIqResult(iq), content: [{ tag: 'result', attrs: {}, content: Buffer.from(JSON.stringify({ data: graphql })) }] }))
		// Alamat foto WhatsApp membawa tanda tangan dengan tanda `&`; bila rusak, server menolaknya.
		photoServer = createServer((req, res) => {
			const signed = req.url === '/foto.jpg?ccb=11-4&oh=SIGN'
			res.writeHead(signed ? 200 : 403, { 'content-type': 'image/jpeg' }).end(signed ? photo : '')
		})
		await new Promise(r => photoServer.listen(0, '127.0.0.1', r))
	})
	after(async () => {
		photoServer.close()
		await bot.stop()
	})

	test('status terkirim, dibaca, dan diputar', async () => {
		const seen = []
		const listener = r => seen.push(r)
		client.on('receipt', listener)
		let sent
		await receive(async () => { sent = await client.send(USER, 'halo') })
		await pushReceipt(sent.id)
		// Perangkat kedua milik orang yang sama, lalu perangkat lain milik bot sendiri.
		await pushReceipt(sent.id, { from: USER.replace('@', ':7@') })
		await pushReceipt(sent.id, { from: `${BOT}:3@s.whatsapp.net`, recipient: USER, type: 'read' })
		await pushReceipt(sent.id, { type: 'read' })
		await pushReceipt(sent.id, { type: 'played' })
		await sleep(400)
		client.off('receipt', listener)
		assert.deepEqual(seen.map(r => r.status), ['delivered', 'read', 'played'])
		assert.deepEqual([seen[1].chat, seen[1].by, +seen[1].at, seen[1].message.text], [USER, USER, now * 1000, 'halo'])
	})

	test('di grup, tiap anggota dilaporkan sendiri-sendiri', async () => {
		const seen = []
		const listener = r => seen.push(`${r.by} ${r.status}`)
		client.on('receipt', listener)
		for (const participant of [...MEMBERS, BOT_LID]) await pushReceipt('PESANGRUP1', { from: GROUP, participant, type: 'read' })
		await sleep(400)
		client.off('receipt', listener)
		assert.deepEqual(seen, MEMBERS.map(jid => `${jid} read`))
	})

	test('batas akun: normal, dibatasi, dan kuota chat baru', async () => {
		graphql = { xwa2_fetch_account_reachout_timelock: { is_active: false }, xwa2_message_capping_info: {} }
		assert.deepEqual(await client.limits(), { restricted: false, newChats: undefined })
		const changed = once(client, 'restriction')
		graphql = {
			xwa2_fetch_account_reachout_timelock: { is_active: true, time_enforcement_ends: '1900000000', enforcement_type: 'BIZ_QUALITY' },
			xwa2_message_capping_info: { total_quota: '100', used_quota: '100', capping_status: 'CAPPED', cycle_end_timestamp: '1900000500' }
		}
		assert.deepEqual(await client.limits(), {
			restricted: true, until: new Date(1.9e12), reason: 'BIZ_QUALITY', newChats: { total: 100, used: 100, capped: true, resetAt: new Date(1_900_000_500_000) }
		})
		assert.equal((await changed).restricted, true)
	})

	test('event restriction saat WhatsApp mencabut lalu memasang pembatasan', async () => {
		const seen = []
		const listener = r => seen.push([r.restricted, r.until?.getTime()])
		client.on('restriction', listener)
		await notify('NotificationUserReachoutTimelockUpdate', { xwa2_notify_account_reachout_timelock: { is_active: false } })
		await notify('NotificationUserReachoutTimelockUpdate', { xwa2_notify_account_reachout_timelock: { is_active: true, time_enforcement_ends: '1900000900', enforcement_type: 'DEFAULT' } })
		await sleep(400)
		client.off('restriction', listener)
		assert.deepEqual(seen, [[false, undefined], [true, 1_900_000_900_000]])
	})

	test('pesan yang ditolak WhatsApp ketahuan', async () => {
		const failed = engine === 'baileys' && once(client, 'receipt')
		const stop = bot.server.onCapturedStanza(s => s.tag === 'message' && (stop(), bot.pipeline.sendStanza({ tag: 'ack', attrs: { id: s.attrs.id, class: 'message', from: USER, error: '479', t: String(now) } })))
		if (engine === 'zapo') return assert.rejects(client.send(USER, 'ditolak'), /479/)
		const sent = await client.send(USER, 'ditolak')
		const report = await failed
		assert.deepEqual([report.status, report.code, report.key.id], ['failed', '479', sent.id])
	})

	test('pasang dan lepas pin', async () => {
		let sent
		await receive(async () => { sent = await client.send(USER, 'penting') })
		assert.equal((await receive(() => sent.pin())).pinInChatMessage.type, 1)
		const unpin = (await receive(() => sent.unpin())).pinInChatMessage
		assert.deepEqual([unpin.type, unpin.key.id], [2, sent.id])
	})

	test('edit caption tanpa mengunggah ulang medianya', async () => {
		let sent
		const original = (await receive(async () => { sent = await client.send(USER, { image: png, caption: 'lama' }) })).imageMessage
		const { protocolMessage } = await receive(() => sent.edit('baru'))
		const edited = protocolMessage.editedMessage.imageMessage
		assert.deepEqual([protocolMessage.key.id, edited.caption, edited.directPath], [sent.id, 'baru', original.directPath])
		assert.ok(!edited.contextInfo?.isForwarded, 'tidak boleh bertanda diteruskan')
		let audio
		await receive(async () => { audio = await client.send(USER, { audio: Buffer.from('OggS0000'), mimetype: 'audio/ogg' }) })
		await assert.rejects(audio.edit('x'), /tidak punya caption/)
	})

	test('link grup dikirim dengan nama dan foto grup', async () => {
		let expired = false
		let asked = 0
		bot.server.registerIqHandler({ xmlns: 'w:g2', type: 'get', childTag: 'invite' }, iq => {
			asked++
			if (expired) return { tag: 'iq', attrs: { id: iq.attrs.id, from: 'g.us', type: 'error' }, content: [{ tag: 'error', attrs: { code: '410', text: 'gone' } }] }
			return { ...buildIqResult(iq), content: [{ tag: 'group', attrs: { id: GROUP.split('@')[0], subject: 'Grup Tes', creation: '1700000000', size: '2', s_t: '1700000000' }, content: [] }] }
		})
		bot.server.registerIqHandler({ xmlns: 'w:profile:picture', type: 'get' }, iq => ({
			...buildIqResult(iq), content: [{ tag: 'picture', attrs: { id: '1', type: 'preview', url: `http://127.0.0.1:${photoServer.address().port}/foto.jpg?ccb=11-4&oh=SIGN`, direct_path: '/foto.jpg' } }]
		}))
		const text = `Gabung ya: ${INVITE}?mode=ac_t !`
		const message = (await receive(() => client.send(USER, text))).extendedTextMessage
		assert.deepEqual([message.text, message.matchedText, message.title], [text, `${INVITE}?mode=ac_t`, 'Grup Tes'])
		assert.deepEqual(Buffer.from(message.jpegThumbnail), photo)
		await receive(() => client.send(USER, text))
		assert.equal(asked, 1, 'info grup yang sama tidak ditanyakan dua kali')

		const plain = await receive(() => client.send(USER, { text, linkPreview: null }))
		assert.ok(!plain.extendedTextMessage?.title, 'pratinjau bisa dimatikan')
		expired = true
		const dead = await receive(() => client.send(USER, { text: 'https://chat.whatsapp.com/KodeSudahKedaluwarsa' }))
		assert.match(JSON.stringify(dead), /KodeSudahKedaluwarsa/)
	})
})
