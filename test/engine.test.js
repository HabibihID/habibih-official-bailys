import { buildGroupNotification, buildIqResult } from '@zapo-js/fake-server'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import sharp from 'sharp'
import { Client, sleep } from '../dist/index.js'
import { antiCall, antiLink, welcome } from '../dist/plugins/index.js'
import { BOT, engineOptions, NEW, NEW_LID, once, pairedBot, tmp, USER } from './helper.js'

const GROUP = '120363000000000001@g.us'
const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#0a0' } }).png().toBuffer()

for (const engine of ['baileys', 'zapo']) describe(`mesin ${engine}`, () => {
	let bot, client, peer
	/** Jalankan aksi lalu kembalikan pesan yang benar-benar diterima (dan didekripsi) lawan chat. */
	const receive = async (action, count = 1) => {
		const got = []
		const wait = (async () => { while (got.length < count) got.push((await peer.expectMessage({ timeoutMs: 10000 })).message) })()
		await Promise.all([wait, action()])
		return count === 1 ? got[0] : got
	}
	const text = m => m.conversation || m.extendedTextMessage?.text

	before(async () => {
		bot = await pairedBot(engine, { owner: '6289999999999', replies: { error: 'ERR' } })
		;({ client, peer } = bot)
		client.command('ping', m => m.reply('pong'))
		client.command('rusak', () => { throw new Error('sengaja') })
		client.command('khusus', { owner: true }, m => m.reply('rahasia'))
		client.command('echo', { minArgs: 1, usage: '<teks>' }, m => m.reply(m.query))
		client.command('sekali', { cooldown: 30 }, m => m.reply('ok'))
	})
	after(() => bot.stop())

	test('tertaut lewat QR', () => assert.equal(client.me.id, `${BOT}@s.whatsapp.net`))

	test('bot memulai chat duluan ke nomor baru (akun LID)', async () => {
		const stranger = await bot.server.createFakePeer({ jid: NEW_LID, aliases: [NEW] }, bot.pipeline)
		const stanza = bot.server.expectStanza({ tag: 'message' }, { timeoutMs: 10000 })
		assert.equal(await client.exists('6284444444444') !== null, true)
		await client.send('6284444444444', 'kenalan')
		assert.equal(text((await stranger.decryptStanza(await stanza)).message), 'kenalan')
	})

	test('command, argumen, izin, cooldown, dan error', async () => {
		assert.equal(text(await receive(() => peer.sendConversation('.ping'))), 'pong')
		assert.equal(text(await receive(() => peer.sendConversation('!ECHO halo\nbaris dua'))), 'halo\nbaris dua')
		assert.match(text(await receive(() => peer.sendConversation('.echo'))), /\.echo <teks>/)
		assert.match(text(await receive(() => peer.sendConversation('.khusus'))), /owner/)
		assert.equal(text(await receive(() => peer.sendConversation('.sekali'))), 'ok')
		assert.match(text(await receive(() => peer.sendConversation('.sekali'))), /Tunggu/)
		assert.equal(text(await receive(() => peer.sendConversation('.rusak'))), 'ERR')
		assert.equal(bot.errors.pop()[1].message, 'sengaja')
		assert.equal(text(await receive(() => peer.sendConversation('.ping'))), 'pong')
	})

	test('tombol, gambar bertombol, list, carousel sampai di lawan chat', async () => {
		const simple = (await receive(() => client.send(USER, { text: 'Pilih', footer: 'kaki', buttons: [{ text: 'Ping', id: '.ping' }] }))).interactiveMessage
		assert.equal(simple.body.text, 'Pilih')
		assert.deepEqual(JSON.parse(simple.nativeFlowMessage.buttons[0].buttonParamsJson), { display_text: 'Ping', id: '.ping' })
		const withImage = (await receive(() => client.send(USER, { image: png, title: 'J', text: 'isi', buttons: [{ text: 'Web', url: 'https://a.id' }] }))).interactiveMessage
		assert.ok(withImage.header.imageMessage.directPath)
		assert.equal(withImage.nativeFlowMessage.buttons[0].name, 'cta_url')
		const list = (await receive(() => client.send(USER, { text: 'Menu', buttonText: 'Buka', sections: [{ title: 's', rows: [{ title: 'Ping', id: '.ping' }] }] }))).listMessage
		assert.equal(list.sections[0].rows[0].rowId, '.ping')
		const cards = (await receive(() => client.send(USER, { text: 'Katalog', cards: [{ image: png, body: '1', buttons: ['a'] }, { image: png, body: '2', buttons: ['b'] }] }))).interactiveMessage
		assert.equal(cards.carouselMessage.cards.length, 2)
	})

	test('klik tombol dan pilihan list menjalankan command', async () => {
		assert.equal(text(await receive(() => peer.sendMessage({ templateButtonReplyMessage: { selectedId: '.ping', selectedDisplayText: 'Ping', selectedIndex: 0 } }))), 'pong')
		assert.equal(text(await receive(() => peer.sendMessage({ listResponseMessage: { title: 'Ping', listType: 1, singleSelectReply: { selectedRowId: '.ping' } } }))), 'pong')
		const seen = once(client, 'message')
		await peer.sendMessage({ interactiveResponseMessage: { body: { text: 'Satu' }, nativeFlowResponseMessage: { name: 'menu_options', paramsJson: '{"id":"pilih-1"}', version: 3 } } })
		const m = await seen
		assert.deepEqual([m.type, m.text, m.label], ['button', 'pilih-1', 'Satu'])
	})

	test('ask() menunggu jawaban', async () => {
		client.command('daftar', async m => {
			const name = await m.ask('Nama?')
			await m.reply(`Hai ${name.text}`)
		})
		assert.equal(text(await receive(() => peer.sendConversation('.daftar'))), 'Nama?')
		assert.equal(text(await receive(() => peer.sendConversation('Budi'))), 'Hai Budi')
	})

	test('media bolak-balik, stiker, album', async () => {
		const image = (await receive(() => client.send(USER, { image: png, caption: 'c' }))).imageMessage
		assert.ok(image.directPath)
		const blob = await bot.server.publishMediaBlob({ mediaType: 'image', plaintext: png })
		const seen = once(client, 'message')
		await peer.sendMessage({ imageMessage: { mimetype: 'image/png', url: bot.server.mediaUrl(blob.path), directPath: blob.path, mediaKey: blob.mediaKey, fileSha256: blob.fileSha256, fileEncSha256: blob.fileEncSha256, fileLength: png.length } })
		const incoming = await seen
		assert.deepEqual([incoming.type, incoming.isMedia], ['image', true])
		assert.deepEqual(await incoming.download(), png)
		assert.equal((await receive(() => client.sendSticker(USER, png, { pack: 'p' }))).stickerMessage.mimetype, 'image/webp')
		assert.equal((await receive(() => client.send(USER, { audio: '/tmp/habibih-test.mp4', ptt: true }))).audioMessage.ptt, true)
		const album = await receive(() => client.sendAlbum(USER, [{ image: png }, { image: png }], { caption: 'dua' }), 3)
		assert.equal(album[0].albumMessage.expectedImageCount, 2)
		assert.equal(album[1].imageMessage.caption, 'dua')
		assert.ok(album[2].messageContextInfo.messageAssociation.parentMessageKey.id)
	})

	test('reaksi, edit, hapus, poll, lokasi, kontak', async () => {
		let sent
		await receive(async () => { sent = await client.send(USER, 'awal') })
		const edited = await receive(() => sent.edit('baru'))
		assert.match(JSON.stringify(edited), /"text":"baru"|"conversation":"baru"/)
		assert.equal((await receive(() => sent.react('🔥'))).reactionMessage.text, '🔥')
		assert.equal((await receive(() => sent.delete())).protocolMessage.key.id, sent.id)
		const poll = await receive(() => client.send(USER, { poll: { name: 'Q', options: ['A', 'B'] } }))
		assert.equal((poll.pollCreationMessageV3 ?? poll.pollCreationMessage).options.length, 2)
		assert.equal((await receive(() => client.send(USER, { location: { latitude: -6.2, longitude: 106.8 } }))).locationMessage.degreesLatitude, -6.2)
		assert.match((await receive(() => client.send(USER, { contact: { name: 'A', phone: '62812345678' } }))).contactMessage.vcard, /62812345678/)
	})

	test('event reaksi, hapus, dan edit dari lawan chat', async () => {
		const first = once(client, 'message')
		await peer.sendConversation('asli', { id: 'MSGASLI1' })
		await first
		const reaction = once(client, 'reaction')
		await peer.sendReaction({ targetMessageId: 'MSGASLI1', emoji: '👍' })
		const r = await reaction
		assert.deepEqual([r.emoji, r.key.id], ['👍', 'MSGASLI1'])
		const edit = once(client, 'edit')
		await peer.sendMessageEdit({ targetMessageId: 'MSGASLI1', newText: 'diubah' })
		const e = await edit
		assert.deepEqual([e.message?.text, e.edited.text], ['asli', 'diubah'])
		const gone = once(client, 'delete')
		await peer.sendMessageRevoke({ targetMessageId: 'MSGASLI1' })
		assert.equal((await gone).message.text, 'asli')
	})

	test('vote poll dibaca sebagai nama pilihan', async () => {
		let sent
		await receive(async () => { sent = await client.send(USER, { poll: { name: 'Q', options: ['Nasi', 'Mie'] } }) })
		const vote = once(client, 'vote')
		client.engine.emit('vote', sent.key, { remoteJid: USER, id: 'x' }, [createHash('sha256').update('Mie').digest()])
		assert.deepEqual((await vote).options, ['Mie'])
	})

	test('grup: info admin, command admin, anti-link, sambutan, kick', async () => {
		const role = { [BOT]: 'admin' }
		bot.server.registerIqHandler({ xmlns: 'w:g2', type: 'get', childTag: 'query' }, iq => {
			const result = buildIqResult(iq)
			return { ...result, attrs: { ...result.attrs, from: GROUP }, content: [{
				tag: 'group', attrs: { id: GROUP.split('@')[0], subject: 'Grup Tes', creation: '1700000000', creator: `${BOT}@s.whatsapp.net`, s_t: '1700000000', s_o: `${BOT}@s.whatsapp.net` },
				content: [`${BOT}@s.whatsapp.net`, USER].map(jid => ({ tag: 'participant', attrs: { jid, ...(role[jid.split('@')[0]] ? { type: 'admin' } : {}) } }))
			}] }
		})
		const info = await client.groupInfo(GROUP)
		assert.equal(info.name, 'Grup Tes')
		assert.equal(await client.isBotAdmin(GROUP), true)
		assert.equal(await client.isAdmin(GROUP, USER), false)

		const receiveGroup = async action => (await Promise.all([peer.expectGroupMessage(GROUP, { timeoutMs: 10000, senderJid: `${BOT}:1@s.whatsapp.net` }), action()]))[0].message
		client.command('tutup', { admin: true }, m => m.reply('ditutup'))
		assert.match(text(await receiveGroup(() => peer.sendGroupConversation(GROUP, '.tutup'))), /admin/)

		client.plugin(antiLink({ kick: true }), welcome())
		const kicked = new Promise(r => bot.server.onOutboundGroupOp(op => op.action === 'remove' && r(op)))
		const seenText = []
		const listen = (async () => { while (!seenText.some(t => /dilarang/.test(t ?? ''))) seenText.push(text((await peer.expectGroupMessage(GROUP, { timeoutMs: 10000, senderJid: `${BOT}:1@s.whatsapp.net` })).message)) })()
		await peer.sendGroupConversation(GROUP, 'gabung https://chat.whatsapp.com/abc')
		await listen
		assert.deepEqual((await kicked).participantJids, [USER])

		const hello = receiveGroup(() => bot.pipeline.sendStanza(buildGroupNotification({ id: 'N1', groupJid: GROUP, participant: USER, children: [{ tag: 'add', attrs: {}, content: [{ tag: 'participant', attrs: { jid: '6283333333333@s.whatsapp.net' } }] }] })))
		assert.match(text(await hello), /@6283333333333, selamat datang di \*Grup Tes\*/)
	})

	test('status grup: teks, gambar, video, audio, dan hapus', async () => {
		const video = '/tmp/habibih-test.mp4'
		for (const [kind, content] of [['extendedTextMessage', 'halo'], ['imageMessage', { image: png, caption: 'c' }], ['videoMessage', { video, caption: 'c' }], ['audioMessage', { audio: video }]]) {
			const stanza = new Promise(r => { const off = bot.server.onCapturedStanza(s => s.tag === 'message' && (off(), r(s))) })
			const [received, sent] = await Promise.all([peer.expectGroupMessage(GROUP, { timeoutMs: 10000, senderJid: `${BOT}:1@s.whatsapp.net` }), client.sendGroupStatus(GROUP, content)])
			const post = received.message.groupStatusMessageV2.message[kind]
			assert.ok(post, kind)
			assert.equal(post.contextInfo.isGroupStatus, true)
			if (typeof content === 'object' && content.caption) assert.equal(post.caption, 'c')
			assert.equal((await stanza).content.find(n => n.tag === 'meta').attrs.is_group_status, 'true')
			assert.equal(sent.isGroupStatus, true)
		}
		await assert.rejects(client.sendGroupStatus(USER, 'x'), /bukan grup/)
	})

	test('paket stiker, forward pesan sendiri, dan pesan terjadwal', async () => {
		const pack = (await receive(() => client.send(USER, { stickerPack: { name: 'n', publisher: 'p', cover: png, stickers: [{ data: png, emojis: ['😀'] }] } }))).stickerPackMessage
		assert.equal(pack.stickers.length, 1)
		let sent
		await receive(async () => { sent = await client.send(USER, { image: png, caption: 'asli' }) })
		assert.equal((await receive(() => sent.forward(USER))).imageMessage.caption, 'asli')
		// Server tiruan membalas dengan class "receipt"; WhatsApp asli memakai "message".
		const send = bot.pipeline.sendStanza.bind(bot.pipeline)
		bot.pipeline.sendStanza = n => send(n.tag === 'ack' && n.attrs.class === 'receipt' && engine === 'baileys' ? { ...n, attrs: { ...n.attrs, class: 'message' } } : n)
		await client.send(USER, 'nanti', { scheduledTimestamp: new Date(Date.now() + 3_600_000) })
		bot.pipeline.sendStanza = send
	})

	test('telepon masuk ditolak otomatis', async () => {
		client.plugin(antiCall({ message: null }))
		const rejected = bot.server.expectStanza({ tag: 'call' }, { timeoutMs: 10000 })
		await bot.pipeline.sendStanza({ tag: 'call', attrs: { from: USER, id: 'C1', t: String(Math.floor(Date.now() / 1000)) }, content: [{ tag: 'offer', attrs: { 'call-id': 'CALL1', 'call-creator': USER }, content: [{ tag: 'audio', attrs: { enc: 'opus', rate: '16000' } }] }] })
		const stanza = await rejected
		assert.equal(stanza.content[0].tag, 'reject')
		if (stanza.attrs.id) await bot.pipeline.sendStanza({ tag: 'ack', attrs: { id: stanza.attrs.id, class: 'call', from: USER } })
	})

	test('200 pesan sekaligus dijawab semua', async () => {
		const total = 200
		const start = Date.now()
		const stanzas = []
		const stopListening = bot.server.onCapturedStanza(s => s.tag === 'message' && stanzas.push(s))
		for (let i = 0; i < total; i++) await peer.sendConversation(`.echo ${i}`)
		while (stanzas.length < total && Date.now() - start < 30000) await sleep(5)
		stopListening()
		console.log(`# ${engine}: ${total} command selesai dalam ${Date.now() - start} ms`)
		const replies = []
		for (const s of stanzas) replies.push((await peer.decryptStanza(s)).message)
		assert.deepEqual(replies.map(text).map(Number).sort((a, b) => a - b), Array.from({ length: total }, (_, i) => i))
	})

	test('koneksi putus lalu tersambung lagi sendiri dan tetap menjawab', async () => {
		const back = bot.server.waitForNextAuthenticatedPipeline(20000)
		bot.pipeline.config.connection.close(1011, 'tes')
		bot.pipeline = await back
		await sleep(1500)
		const answered = bot.server.expectStanza({ tag: 'message' }, { timeoutMs: 10000 })
		peer.deps.pushStanza = node => bot.pipeline.sendStanza(node)
		await peer.sendConversation('.ping')
		await answered
	})

	test('pesan saat koneksi putus ditahan, urut, dan tidak ganda', async () => {
		const back = bot.server.waitForNextAuthenticatedPipeline(20000)
		const stanzas = []
		const off = bot.server.onCapturedStanza(s => s.tag === 'message' && stanzas.push(s))
		bot.pipeline.config.connection.close(1011, 'tes')
		await sleep(30)
		const sent = await Promise.all([1, 2, 3, 4, 5].map(i => client.send(USER, `antre ${i}`)))
		bot.pipeline = await back
		peer.deps.pushStanza = node => bot.pipeline.sendStanza(node)
		await sleep(200)
		off()
		const texts = []
		for (const s of stanzas) texts.push(text((await peer.decryptStanza(s)).message))
		// zapo mengirim ulang balasan lama yang belum sempat dikonfirmasi server; ID-nya sama, jadi tidak tampil ganda di HP.
		assert.deepEqual(texts.filter(t => t.startsWith('antre')), [1, 2, 3, 4, 5].map(i => `antre ${i}`))
		assert.equal(new Set(sent.map(s => s.id)).size, 5)
	})

	test('sesi tersimpan: nyala ulang tanpa QR', async () => {
		await client.stop()
		await assert.rejects(client.send(USER, 'x'), /dihentikan/)
		const again = new Client({ engine, sessionsDir: bot.sessionsDir, printLogin: false, engineOptions: engineOptions(engine, bot.server) })
		again.on('qr', () => assert.fail('tidak boleh minta QR lagi'))
		const ready = once(again, 'ready')
		await again.start()
		assert.equal((await ready).id, `${BOT}@s.whatsapp.net`)
		await again.stop()
		assert.deepEqual(bot.errors, [])
	})
})

test('plugin folder: muat, hot reload, file rusak tidak menjatuhkan bot', async () => {
	const dir = tmp()
	mkdirSync(join(dir, 'sub'))
	writeFileSync(join(dir, 'a.js'), 'export default { name: "a", run: () => 1 }')
	writeFileSync(join(dir, 'sub', 'b.cjs'), 'module.exports = [{ name: ["b", "bb"], run: () => 1 }]')
	writeFileSync(join(dir, 'c.js'), 'ini bukan javascript')
	const client = new Client()
	const errors = []
	client.on('error', (_, where) => errors.push(where))
	assert.equal(await client.loadCommands(dir, { watch: true }), 2)
	assert.deepEqual(errors, ['plugin c.js'])
	writeFileSync(join(dir, 'a.js'), 'export default { name: "baru", run: () => 2 }')
	await sleep(1000)
	assert.deepEqual(client.commands.list.map(c => [c.name].flat()[0]).sort(), ['b', 'baru'])
	await client.stop()
})
