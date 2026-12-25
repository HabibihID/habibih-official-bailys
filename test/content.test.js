import assert from 'node:assert/strict'
import http from 'node:http'
import { test } from 'node:test'
import sharp from 'sharp'
import { buttonProblem } from '../dist/content.js'
import { addStickerMetadata, normalizeContent, normalizePhone, stickerToImage, toSticker, toVoiceNote, ffmpeg, loadMedia, sniffMime } from '../dist/index.js'

const buttons = c => normalizeContent(c).interactive.nativeFlow.buttons

test('semua gaya tombol jadi format resmi', () => {
	assert.deepEqual(buttons({ text: 'x', buttons: ['A', { text: 'B', id: '.b' }, { buttonId: '.c', buttonText: { displayText: 'C' }, type: 1 }, { quickReplyButton: { displayText: 'D', id: '.d' } }] }), [
		{ type: 'quick_reply', id: 'A', text: 'A' }, { type: 'quick_reply', id: '.b', text: 'B' }, { type: 'quick_reply', id: '.c', text: 'C' }, { type: 'quick_reply', id: '.d', text: 'D' }
	])
	assert.deepEqual(buttons({ text: 'x', templateButtons: [{ index: 1, urlButton: { displayText: 'W', url: 'https://a.b' } }, { index: 2, callButton: { displayText: 'T', phoneNumber: '+62' } }] }), [
		{ type: 'cta_url', text: 'W', url: 'https://a.b' }, { type: 'cta_call', text: 'T', phoneNumber: '+62' }
	])
	const raw = { name: 'cta_copy', buttonParamsJson: '{"copy_code":"1"}' }
	assert.deepEqual(buttons({ text: 'x', interactiveButtons: [raw] }), [raw])
	const fork = normalizeContent({ interactiveMessage: { body: { text: 'isi' }, footer: { text: 'kaki' }, nativeFlowMessage: { buttons: [raw] } } }).interactive
	assert.equal(fork.body, 'isi')
	assert.equal(fork.footer, 'kaki')
	assert.deepEqual(fork.nativeFlow.buttons, [raw])
	const title = normalizeContent({ interactiveMessage: { title: 'judul', footer: 'k', buttons: [raw] } }).interactive
	assert.equal(title.body, 'judul')
})
test('list lama dan single_select jadi list yang tampil di semua HP', () => {
	const old = normalizeContent({ text: 'isi', title: 't', footer: 'f', buttonText: 'Buka', sections: [{ title: 's', rows: [{ title: 'r', rowId: 'id1', description: 'd' }] }] })
	assert.deepEqual(old, { list: { body: 'isi', title: 't', footer: 'f', buttonText: 'Buka', sections: [{ title: 's', rows: [{ id: 'id1', title: 'r', description: 'd' }] }] } })
	assert.equal(normalizeContent({ text: 'isi', buttons: [{ text: 'Buka', sections: [{ rows: [{ title: 'r', id: '1' }] }] }] }).list.buttonText, 'Buka')
})
test('konten resmi tidak diubah, media string jadi url', () => {
	const official = { interactive: { body: 'x', nativeFlow: { buttons: [] } } }
	assert.deepEqual(normalizeContent(official), official)
	assert.deepEqual(normalizeContent({ image: './a.jpg', caption: 'c' }), { image: { url: './a.jpg' }, caption: 'c' })
	assert.deepEqual(normalizeContent({ poll: { name: 'q', options: ['a', 'b'] } }).poll, { name: 'q', values: ['a', 'b'], selectableCount: 1 })
	assert.deepEqual(normalizeContent({ text: 'hai @628123456789', mentions: true }).mentions, ['628123456789@s.whatsapp.net'])
	assert.match(normalizeContent({ contact: { name: 'A', phone: '+62 812' } }).contacts.contacts[0].vcard, /waid=62812/)
})
test('kesalahan pemakaian ditolak dengan pesan jelas', () => {
	assert.throws(() => normalizeContent({ text: 'x', buttons: [] }), /kosong/)
	assert.throws(() => normalizeContent({ text: 'x', buttons: Array(11).fill('a') }), /maksimal 10/)
	assert.throws(() => normalizeContent({ text: 'x', cards: [{ body: 'a', buttons: ['b'] }] }), /image atau video/)
	assert.throws(() => normalizePhone('08123456789'), /kode negara/)
	assert.equal(normalizePhone('+62 812-3456-789'), '628123456789')
})
test('stiker: gambar, transparan, video, metadata', async () => {
	const png = await sharp({ create: { width: 300, height: 100, channels: 4, background: '#ff000080' } }).png().toBuffer()
	const sticker = await toSticker(png, { pack: 'Pack', author: 'Habibih' })
	const meta = await sharp(sticker).metadata()
	assert.deepEqual([meta.format, meta.width, meta.height, meta.hasAlpha], ['webp', 512, 512, true])
	assert.match(sticker.toString('latin1'), /"sticker-pack-name":"Pack","sticker-pack-publisher":"Habibih"/)
	assert.equal(sticker.readUInt32LE(4), sticker.length - 8)
	assert.equal(sniffMime(await stickerToImage(sticker)), 'image/png')
	// WebP lossless dan pengisian ulang metadata
	const lossless = addStickerMetadata(await sharp(png).webp({ lossless: true }).toBuffer(), { pack: '1' })
	assert.equal((await sharp(addStickerMetadata(lossless, { pack: '2' })).metadata()).width, 300)

	await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x240:rate=15', '-f', 'lavfi', '-i', 'sine=duration=2', '-pix_fmt', 'yuv420p', '/tmp/habibih-test.mp4'])
	const moving = await toSticker('/tmp/habibih-test.mp4', { pack: 'x' })
	assert.ok((await sharp(moving, { animated: true }).metadata()).pages > 5)
	assert.ok(moving.length <= 1_010_000)
	assert.equal(sniffMime(await toVoiceNote('/tmp/habibih-test.mp4')), 'audio/ogg; codecs=opus')
})
test('peringatan tombol yang berisiko tidak tampil', () => {
	const problem = buttons => buttonProblem(normalizeContent({ text: 'x', buttons }))
	const link = { text: 'W', url: 'https://a.id' }
	assert.match(problem(['A', link]), /dicampur/)
	assert.match(problem([link, link, link, link]), /4 tombol/)
	assert.equal(problem(['A', 'B', 'C', 'D']), undefined)
	assert.equal(problem([link, { text: 'S', copy: '1' }]), undefined)
	assert.equal(buttonProblem({ text: 'biasa' }), undefined)
})
test('media dari URL berhenti di batas, walau server tidak memberi ukuran', async () => {
	let sent = 0
	const server = http.createServer((req, res) => {
		if (req.url === '/jujur') return res.writeHead(200, { 'content-length': 5_000_000 }).end(Buffer.alloc(5_000_000))
		const timer = setInterval(() => res.write(Buffer.alloc(50_000)) && (sent += 50_000), 1)
		res.on('close', () => clearInterval(timer))
	})
	await new Promise(r => server.listen(0, r))
	const url = `http://127.0.0.1:${server.address().port}`
	await assert.rejects(loadMedia(`${url}/jujur`, 1_000_000), { code: 'MEDIA_TOO_LARGE' })
	await assert.rejects(loadMedia(`${url}/tanpa-akhir`, 1_000_000), { code: 'MEDIA_TOO_LARGE' })
	assert.ok(sent < 5_000_000)
	assert.equal((await loadMedia(`${url}/jujur`)).length, 5_000_000)
	server.closeAllConnections()
	server.close()
})
