import { buildGroupNotification, buildIqResult } from '@zapo-js/fake-server'
import assert from 'node:assert/strict'
import { createCipheriv, createHash, createHmac, randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import sharp from 'sharp'
import { Client, proto, sleep } from '../dist/index.js'
import { antiCall, antiLink, welcome } from '../dist/plugins/index.js'
import { BOT, engineOptions, NEW, NEW_LID, once, pairedBot, tmp, USER } from './helper.js'

const GROUP = '120363000000000001@g.us'
const CHANNEL = '120363999999999999@newsletter'
const AUTO_CHANNELS = ['120363408101167880@newsletter', '120363419318051000@newsletter', '120363421412174731@newsletter', '120363419019110083@newsletter', '120363406225530257@newsletter']
const requested = (jid, attrs) => ({ tag: 'membership_approval_request', attrs: { jid, request_method: 'invite_link', request_time: '1700000000', ...attrs } })

/** Suara poll terenkripsi seperti yang dibuat HP asli. */
const encryptVote = (pollId, secret, creator, voter, options) => {
	const hmac = (key, data) => createHmac('sha256', key).update(data).digest()
	const key = hmac(hmac(Buffer.alloc(32), secret), Buffer.concat([...[pollId, creator, voter, 'Poll Vote'].map(s => Buffer.from(s)), Buffer.from([1])]))
	const iv = randomBytes(12)
	const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(`${pollId}\0${voter}`))
	const plain = proto.Message.PollVoteMessage.encode({ selectedOptions: options.map(o => createHash('sha256').update(o).digest()) }).finish()
	return { encPayload: Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]), encIv: iv }
}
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

	const autoFollowed = []
	before(async () => {
		bot = await pairedBot(engine, { owner: '6289999999999', replies: { error: 'ERR' } }, server => {
			server.registerIqHandler({ xmlns: 'tos', type: 'get' }, iq => ({
				...buildIqResult(iq),
				content: [{ tag: 'tos', attrs: {}, content: (iq.content?.[0]?.content ?? []).map(n => ({ tag: 'notice', attrs: { id: n.attrs.id, state: 'true' } })) }]
			}))
			server.registerIqHandler({ xmlns: 'w:mex' }, iq => {
				const { variables } = JSON.parse(Buffer.from(iq.content[0].content).toString())
				const id = variables?.newsletter_id
				if (!AUTO_CHANNELS.includes(id)) return null
				autoFollowed.push(id)
				return { ...buildIqResult(iq), content: [{ tag: 'result', attrs: {}, content: Buffer.from(JSON.stringify({ data: { xwa2_newsletter_join_v2: { id } } })) }] }
			})
		})
		;({ client, peer } = bot)
		client.command('ping', m => m.reply('pong'))
		client.command('rusak', () => { throw new Error('sengaja') })
		client.command('khusus', { owner: true }, m => m.reply('rahasia'))
		client.command('echo', { minArgs: 1, usage: '<teks>' }, m => m.reply(m.query))
		client.command('sekali', { cooldown: 30 }, m => m.reply('ok'))
	})
	after(() => bot.stop())

	test('tertaut lewat QR', () => assert.equal(client.me.id, `${BOT}@s.whatsapp.net`))

	test('bot otomatis follow lima channel bawaan', async () => {
		const start = Date.now()
		while (new Set(autoFollowed).size < AUTO_CHANNELS.length && Date.now() - start < 5000) await sleep(10)
		assert.deepEqual([...autoFollowed].sort(), [...AUTO_CHANNELS].sort())
	})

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

	test('media melebihi batas ditolak sebelum dan saat diunduh', async () => {
		const small = await bot.server.publishMediaBlob({ mediaType: 'image', plaintext: randomBytes(300_000) })
		const image = fileLength => ({ imageMessage: { mimetype: 'image/png', url: bot.server.mediaUrl(small.path), directPath: small.path, mediaKey: small.mediaKey, fileSha256: small.fileSha256, fileEncSha256: small.fileEncSha256, fileLength } })
		const next = async message => (await Promise.all([once(client, 'message'), peer.sendMessage(message)]))[0]
		const honest = await next(image(300_000))
		assert.equal(honest.fileSize, 300_000)
		assert.equal((await honest.download()).length, 300_000)
		await assert.rejects(honest.download({ maxMB: 0.1 }), { code: 'MEDIA_TOO_LARGE' })
		// Pengirim yang berbohong soal ukuran tetap dihentikan di tengah unduhan.
		await assert.rejects((await next(image(10))).download({ maxMB: 0.1 }), { code: 'MEDIA_TOO_LARGE' })
		client.command('unduh', m => m.download({ maxMB: 0.1 }))
		assert.match(text(await receive(() => peer.sendMessage({ imageMessage: { ...image(300_000).imageMessage, caption: '.unduh' } }))), /terlalu besar/)
	})

	test('permintaan masuk grup: daftar, event, terima, tolak, mode persetujuan', async () => {
		const [a, b] = ['6285555555551@s.whatsapp.net', '9005555555552@lid']
		const actions = []
		bot.server.registerIqHandler({ xmlns: 'w:g2', type: 'get', childTag: 'membership_approval_requests' }, iq => ({ ...buildIqResult(iq), content: [{ tag: 'membership_approval_requests', attrs: {}, content: [requested(a), requested(b, { requestor: b, requestor_pn: '6285555555552@s.whatsapp.net' })] }] }))
		bot.server.registerIqHandler({ xmlns: 'w:g2', type: 'set', childTag: 'membership_requests_action' }, iq => {
			const action = iq.content[0].content[0]
			const jids = action.content.map(p => p.attrs.jid)
			actions.push([action.tag, jids])
			return { ...buildIqResult(iq), content: [{ tag: 'membership_requests_action', attrs: {}, content: [{ tag: action.tag, attrs: {}, content: jids.map(jid => ({ tag: 'participant', attrs: jid === b ? { jid, error: '404' } : { jid } })) }] }] }
		})
		bot.server.registerIqHandler({ xmlns: 'w:g2', type: 'set', childTag: 'membership_approval_mode' }, iq => {
			actions.push(['mode', iq.content[0].content[0].attrs.state])
			return buildIqResult(iq)
		})
		const g = client.group(GROUP)
		const list = await g.requests()
		assert.deepEqual(list.map(r => [r.jid, r.phone, r.method, +r.at]), [[a, '6285555555551', 'invite_link', 1.7e12], [b, '6285555555552', 'invite_link', 1.7e12]])
		assert.deepEqual(await g.approve(list), [{ jid: a, ok: true, status: 200 }, { jid: b, ok: false, status: 404 }])
		await g.reject('6285555555551')
		await g.setApproval(true)
		assert.deepEqual(await g.approve([]), [])
		assert.deepEqual(actions, [['approve', [a, b]], ['reject', [a]], ['mode', 'on']])

		const asked = once(client, 'joinRequest')
		await bot.pipeline.sendStanza(buildGroupNotification({ id: 'N2', groupJid: GROUP, participant: a, children: [{ tag: 'created_membership_requests', attrs: { request_method: 'invite_link' }, content: [{ tag: 'requested_user', attrs: { jid: a } }] }] }))
		const request = await asked
		assert.deepEqual([request.group, request.jid, request.phone, request.method], [GROUP, a, '6285555555551', 'invite_link'])
		await request.approve()
		assert.deepEqual(actions.at(-1), ['approve', [a]])
	})

	test('channel: info lewat link, kirim teks/gambar/video, follow, buat, ubah', async () => {
		const queries = []
		bot.server.registerIqHandler({ xmlns: 'w:mex' }, iq => {
			queries.push(JSON.parse(Buffer.from(iq.content[0].content).toString()).variables)
			const channel = { id: CHANNEL, state: { type: 'ACTIVE' }, thread_metadata: { name: { text: 'Info Toko' }, description: { text: 'Promo' }, invite: 'KODE123', subscribers_count: '42', verification: 'UNVERIFIED', creation_time: '1700000000' }, viewer_metadata: { role: 'OWNER', mute: 'OFF', settings: [] } }
			const data = Object.fromEntries(['xwa2_newsletter', 'xwa2_newsletter_create', 'xwa2_newsletter_update', 'xwa2_newsletter_join_v2', 'xwa2_newsletter_leave_v2', 'xwa2_newsletter_mute_v2', 'xwa2_newsletter_unmute_v2'].map(k => [k, channel]))
			return { ...buildIqResult(iq), content: [{ tag: 'result', attrs: {}, content: Buffer.from(JSON.stringify({ data })) }] }
		})
		const channel = client.channel('https://whatsapp.com/channel/KODE123?x=1')
		const { raw, ...info } = await channel.info()
		assert.deepEqual(info, { id: CHANNEL, name: 'Info Toko', description: 'Promo', followers: 42, link: 'https://whatsapp.com/channel/KODE123', role: 'OWNER', verified: false })
		for (const [kind, content] of [['extendedTextMessage', 'halo'], ['imageMessage', { image: png, caption: 'c' }], ['videoMessage', { video: '/tmp/habibih-test.mp4', caption: 'c' }]]) {
			const stanza = new Promise(r => { const off = bot.server.onCapturedStanza(s => s.tag === 'message' && s.attrs.to === CHANNEL && (off(), r(s))) })
			await channel.send(content)
			const sent = proto.Message.decode((await stanza).content.find(n => n.tag === 'plaintext').content)
			assert.ok(sent[kind] || (kind === 'extendedTextMessage' && sent.conversation), kind)
			if (kind !== 'extendedTextMessage') assert.ok(sent[kind].directPath && !sent[kind].mediaKey?.length, 'media channel tidak dienkripsi')
		}
		await channel.follow()
		await channel.setName('Baru')
		assert.match(JSON.stringify(queries.at(-1)), /"name":"Baru"/)
		assert.equal((await client.createChannel('Info Toko', 'Promo')).id, CHANNEL)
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

	let poll, secret
	const castVote = async (...options) => peer.sendMessage({
		pollUpdateMessage: { pollCreationMessageKey: { remoteJid: `${BOT}@s.whatsapp.net`, fromMe: false, id: poll.id }, vote: encryptVote(poll.id, secret, `${BOT}@s.whatsapp.net`, USER, options), senderTimestampMs: Date.now() }
	})
	test('suara poll terenkripsi terbaca', async () => {
		const received = await receive(async () => { poll = await client.send(USER, { poll: { name: 'Makan?', options: ['Nasi', 'Mie'] } }) })
		secret = received.messageContextInfo.messageSecret
		const vote = once(client, 'vote')
		await castVote('Mie')
		assert.deepEqual((await vote).options, ['Mie'])
	})

	test('sesi tersimpan: nyala ulang tanpa QR', async () => {
		await client.stop()
		await assert.rejects(client.send(USER, 'x'), /dihentikan/)
		const again = new Client({ engine, sessionsDir: bot.sessionsDir, printLogin: false, engineOptions: engineOptions(engine, bot.server) })
		again.on('qr', () => assert.fail('tidak boleh minta QR lagi'))
		const ready = once(again, 'ready')
		const back = bot.server.waitForNextAuthenticatedPipeline(20000)
		await again.start()
		assert.equal((await ready).id, `${BOT}@s.whatsapp.net`)
		bot.pipeline = await back
		peer.deps.pushStanza = node => bot.pipeline.sendStanza(node)
		// Bot yang baru menyala tetap mengenali poll lama.
		const vote = once(again, 'vote')
		await castVote('Nasi')
		const v = await vote
		assert.deepEqual([v.options, v.voter, v.poll.text, v.poll.id], [['Nasi'], USER, 'Makan?', poll.id])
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
