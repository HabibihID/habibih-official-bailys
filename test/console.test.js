import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'
import { Client, sleep } from '../dist/index.js'
import { consoleLog } from '../dist/plugins/index.js'

const setup = options => {
	const client = new Client()
	client.engine = { name: 'baileys', me: undefined }
	const lines = []
	client.plugin(consoleLog({ color: false, write: l => lines.push(l), ...options }))
	return { client, lines, labels: () => lines.filter(l => /^\d\d:/.test(l)).map(l => l.slice(12, 24).trim()) }
}
const me = { id: '628123456890@s.whatsapp.net', name: 'Habibih' }

test('siklus koneksi: login, putus, pulih, dan semua cara berhenti', async () => {
	const { client, lines, labels } = setup()
	client.emit('connecting')
	client.emit('qr', 'a')
	client.emit('qr', 'b')
	client.emit('close', { reason: 'timedOut', willReconnect: true })
	client.emit('connecting')
	client.emit('close', { reason: 'restartRequired', willReconnect: true })
	client.emit('connecting')
	client.emit('ready', me)
	client.emit('close', { reason: 'connectionLost', willReconnect: true })
	client.emit('connecting')
	client.emit('close', { reason: 'timedOut', willReconnect: true })
	client.emit('connecting')
	client.emit('ready', me)
	client.emit('restriction', { restricted: true, until: new Date(Date.now() + 7_260_500) })
	client.emit('restriction', { restricted: false })
	client.emit('close', { reason: 'connectionReplaced', willReconnect: false })
	client.emit('close', { reason: 'forbidden', willReconnect: false })
	client.emit('close', { reason: 'loggedOut', willReconnect: false })
	client.emit('logout')
	client.emit('close', { reason: 'stopped', willReconnect: false })
	await sleep(50)
	assert.deepEqual(labels(), ['MENGHUBUNGI', 'SCAN QR', 'SCAN QR', 'KEDALUWARSA', 'MENGHUBUNGI', 'TERTAUT', 'TERSAMBUNG', 'PUTUS', 'SAMBUNG', 'SAMBUNG', 'PULIH', 'DIBATASI', 'NORMAL', 'BERHENTI', 'BERHENTI', 'BERHENTI', 'LOGOUT', 'BERHENTI'])
	const text = lines.join('\n')
	assert.match(text, /percobaan ke-2/)
	assert.match(text, /chat baru selama 2 jam 1 menit/)
	assert.match(text, /dipakai di tempat lain[\s\S]*diblokir[\s\S]*dikeluarkan dari HP/)
	assert.match(text, /62812••••890 \(Habibih\)/)
	assert.ok(!text.includes('628123456890'), 'nomor lengkap tidak boleh tampil')
	assert.ok(!text.includes('\x1b'))
	assert.match(text, /@@@@/)
})

test('art: gambar jadi ASCII, teks sendiri, mati, dan file rusak tidak menjatuhkan bot', async () => {
	const file = join(mkdtempSync(join(tmpdir(), 'art-')), 'a.png')
	await sharp({ create: { width: 60, height: 60, channels: 3, background: '#000' } }).composite([{ input: await sharp({ create: { width: 30, height: 60, channels: 3, background: '#fff' } }).png().toBuffer(), left: 0, top: 0 }]).png().toFile(file)
	const show = async art => {
		const { client, lines } = setup({ art })
		client.emit('connecting')
		await sleep(150)
		return lines.join('\n')
	}
	assert.match(await show(file), /^ {2}@{18,}/m)
	assert.match(await show('baris 1\nbaris 2'), /baris 1\n {2}baris 2/)
	assert.ok(!/@@@/.test(await show(false)))
	assert.match(await show(new URL(import.meta.url).pathname), /H A B I B I H/)
})
