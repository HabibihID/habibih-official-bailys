import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { stripVTControlCharacters } from 'node:util'
import type { Client } from '../client.js'
import type { Message } from '../message.js'
import { bareJid, LimitedMap } from '../util.js'
import { ARTS } from './art.js'

export type ConsoleLogOptions = {
	/** Gambar saat bot menyala: nama bawaan, teks ASCII sendiri, path gambar (otomatis diubah ke ASCII), atau `false`. */
	art?: keyof typeof ARTS | (string & {}) | false
	/** Nama bot di layar awal. */
	title?: string
	/** `all` semua pesan, `command` hanya command, `connection` hanya status koneksi. Error selalu tampil. */
	show?: 'all' | 'command' | 'connection'
	/** Tampilkan isi pesan biasa. `false` = hanya siapa dan di mana. */
	showText?: boolean
	/** Zona waktu jam, mis. `Asia/Jakarta`. Default mengikuti server. */
	timeZone?: string
	/** Paksa warna nyala/mati. Default otomatis. */
	color?: boolean
	/** Tujuan tulisan. Default `console.log`. */
	write?: (line: string) => void
}

type Rgb = readonly [number, number, number]
const PINK: Rgb = [237, 147, 177]
const PURPLE: Rgb = [175, 169, 236]
const BLUE: Rgb = [133, 183, 235]
const TEAL: Rgb = [93, 202, 165]
const GREEN: Rgb = [151, 196, 89]
const AMBER: Rgb = [239, 159, 39]
const RED: Rgb = [240, 125, 125]
const GRAY: Rgb = [135, 135, 135]
const WHITE: Rgb = [239, 239, 239]
const GRADIENT = [PINK, PURPLE, BLUE, TEAL]

const REASONS: Record<string, string> = {
	connectionClosed: 'koneksi ditutup', connectionLost: 'jaringan hilang', timedOut: 'tidak ada respons dari WhatsApp', unavailableService: 'server WhatsApp sibuk',
	badSession: 'gangguan pada sesi', connectionReplaced: 'sesi ini dipakai di tempat lain', loggedOut: 'dikeluarkan dari HP', forbidden: 'nomor diblokir WhatsApp',
	multideviceMismatch: 'versi perangkat tidak cocok', stream_error_replaced: 'sesi ini dipakai di tempat lain', stream_error_device_removed: 'dikeluarkan dari HP'
}
/** WhatsApp selalu memutus sekali setelah login pertama; itu bukan gangguan. */
const RESTART = new Set(['restartRequired', 'stream_error_force_login'])
const TYPES: Record<string, string> = {
	image: 'gambar', video: 'video', audio: 'audio', document: 'dokumen', sticker: 'stiker', poll: 'poll', location: 'lokasi', contact: 'kontak', contactsArray: 'kontak', event: 'acara', button: 'tombol', list: 'pilihan list'
}
const MEMBER_ACTIONS = { add: 'masuk', remove: 'keluar', promote: 'jadi admin', demote: 'bukan admin lagi' }
const RAMP = ' .:-=+*#%@'
const LABEL_WIDTH = 12

/** Teks dari orang lain bisa berisi kode terminal; buang supaya tidak mengacaukan layar. */
const clean = (text: string, max: number) => {
	const chars = [...stripVTControlCharacters(text).replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim()]
	return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('')
}
const maskPhone = (phone: string) => (phone.length > 8 ? `${phone.slice(0, 5)}••••${phone.slice(-3)}` : '••••')
const duration = (ms: number) => {
	if (ms < 1000) return `${Math.round(ms)}ms`
	if (ms < 60_000) return `${(ms / 1000).toFixed(1).replace('.0', '')} detik`
	const minutes = Math.floor(ms / 60_000)
	return minutes < 60 ? `${minutes} menit ${Math.floor((ms % 60_000) / 1000)} detik` : `${Math.floor(minutes / 60)} jam ${minutes % 60} menit`
}

const imageToAscii = async (file: string): Promise<string> => {
	const { default: sharp } = await import('sharp')
	const width = 44
	const { height = 1, width: w = 1 } = await sharp(file).metadata()
	// Huruf terminal kira-kira dua kali lebih tinggi daripada lebarnya.
	const rows = Math.min(28, Math.max(4, Math.round((height / w) * width * 0.48)))
	const data = await sharp(file).flatten({ background: '#000' }).resize(width, rows, { fit: 'fill' }).greyscale().normalise().raw().toBuffer()
	return Array.from({ length: rows }, (_, y) => [...data.subarray(y * width, (y + 1) * width)].map(v => RAMP[Math.round((v / 255) * 9)]).join('').trimEnd()).join('\n')
}
const loadArt = async (art: string): Promise<string> => {
	if (Object.hasOwn(ARTS, art)) return ARTS[art as keyof typeof ARTS]
	if (art.includes('\n') || !existsSync(art)) return art
	return imageToAscii(art)
}
const versionOf = (name: string) => {
	try {
		return createRequire(import.meta.url)(name).version as string
	} catch {
		return ''
	}
}

/** Log terminal yang rapi: layar awal dengan ASCII art, status koneksi lengkap, command, dan pesan. */
export const consoleLog = ({ art = 'robot', title = 'HABIBIH', show = 'all', showText = true, timeZone, color, write = console.log }: ConsoleLogOptions = {}) => (client: Client) => {
	const env = process.env
	const colored = color ?? (env.NO_COLOR ? false : !!env.FORCE_COLOR || !!process.stdout.isTTY)
	const paint = ([r, g, b]: Rgb, text: string) => (colored ? `\x1b[38;2;${r};${g};${b}m${text}\x1b[39m` : text)
	const bold = (text: string) => (colored ? `\x1b[1m${text}\x1b[22m` : text)
	const dim = (text: string) => paint(GRAY, text)
	const gradient = (t: number): Rgb => {
		const x = t * (GRADIENT.length - 1)
		const i = Math.min(GRADIENT.length - 2, Math.floor(x))
		const [a, b] = [GRADIENT[i]!, GRADIENT[i + 1]!]
		return [0, 1, 2].map(k => Math.round(a[k]! + (b[k]! - a[k]!) * (x - i))) as unknown as Rgb
	}
	const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone })

	// Nama grup kadang perlu diambil dulu; antrean ini menjaga urutan baris tetap sesuai kejadian.
	let queue = Promise.resolve()
	const line = (rgb: Rgb, icon: string, label: string, text: string | (() => Promise<string>)) => {
		const time = clock.format(new Date())
		const body = typeof text === 'string' ? Promise.resolve(text) : text()
		body.catch(() => {})
		queue = queue.then(async () => write(`${dim(time)}  ${paint(rgb, icon)} ${bold(paint(rgb, label.padEnd(LABEL_WIDTH)))} ${await body}`)).catch(() => {})
	}
	const groupNames = new LimitedMap<string, string>(500)
	const groupName = async (jid: string) => {
		if (!groupNames.has(jid)) {
			const name = client.groupInfo(jid).then(g => g.name, () => 'grup')
			groupNames.set(jid, await Promise.race([name, new Promise<string>(r => setTimeout(r, 1500, 'grup').unref())]))
		}
		return clean(groupNames.get(jid)!, 24)
	}
	const placeOf = async (m: Message) => (m.isGroup ? `di ${await groupName(m.chat)}` : m.isStatus ? 'status' : m.isChannel ? 'channel' : 'chat pribadi')
	const who = (m: Message) => paint(WHITE, clean(m.raw.pushName || (m.phone ? maskPhone(m.phone) : 'tanpa nama'), 20))
	const reasonOf = (reason: string) => REASONS[reason] ?? clean(reason, 60)

	// ── Layar awal ─────────────────────────────────────────────
	let greeted = false
	const greet = () => {
		if (greeted) return
		greeted = true
		const engine = client.engine.name
		const info = [
			['Library', `habibih-official-bailys ${versionOf('../../package.json')}`],
			['Mesin', `${engine} ${versionOf(engine === 'zapo' ? 'zapo-js/package.json' : 'baileys/package.json')}`],
			['Node.js', process.versions.node],
			['Command', `${client.commands.list.length} siap dipakai`]
		]
		queue = queue.then(async () => {
			const picture = art ? await loadArt(art).catch(() => '') : ''
			const rows = picture.split('\n')
			write('')
			if (picture) rows.forEach((row, i) => write(`  ${paint(gradient(rows.length > 1 ? i / (rows.length - 1) : 0), row)}`))
			write('')
			write(`  ${bold([...title].map((ch, i, all) => paint(gradient(all.length > 1 ? i / (all.length - 1) : 0), ch)).join(' '))}`)
			for (const [name, value] of info) write(`  ${dim(name!.padEnd(9))} ${value}`)
			write('')
		}).catch(() => {})
	}

	// ── Koneksi ────────────────────────────────────────────────
	let everReady = false
	let lostAt = 0
	let attempt = 0
	let codes = 0
	let pairing = false
	client.on('connecting', () => {
		greet()
		if (lostAt) line(AMBER, '↻', 'SAMBUNG', `Mencoba menyambung ulang ${dim(`(percobaan ke-${++attempt})`)}`)
		else if (!pairing) line(BLUE, '◌', 'MENGHUBUNGI', 'Membuka koneksi ke WhatsApp')
	})
	client.on('qr', () => line(PURPLE, '▣', 'SCAN QR', ++codes === 1 ? 'Menunggu QR di-scan dari HP' : `QR lama kedaluwarsa, ini yang baru ${dim(`(ke-${codes})`)}`))
	client.on('code', () => line(PURPLE, '▣', 'KODE', ++codes === 1 ? 'Masukkan pairing code di HP' : `Kode lama kedaluwarsa, ini yang baru ${dim(`(ke-${codes})`)}`))
	client.on('ready', me => {
		const account = `${bold(maskPhone(bareJid(me.id).split('@')[0]!))}${me.name && me.name !== '~' ? dim(` (${clean(me.name, 24)})`) : ''}`
		if (lostAt) line(GREEN, '●', 'PULIH', `Tersambung lagi sebagai ${account} ${dim(`· terputus ${duration(Date.now() - lostAt)}`)}`)
		else line(GREEN, '●', 'TERSAMBUNG', `${everReady ? 'Siap' : 'Bot aktif'} sebagai ${account}`)
		everReady = true
		pairing = false
		lostAt = attempt = codes = 0
	})
	client.on('close', ({ reason, willReconnect }) => {
		if (willReconnect && RESTART.has(reason)) {
			pairing = true
			return line(TEAL, '✔', 'TERTAUT', 'Login berhasil, memuat sesi baru')
		}
		if (willReconnect && codes && !everReady) return line(AMBER, '▲', 'KEDALUWARSA', 'Belum ada yang login, membuat kode baru')
		if (willReconnect) {
			if (!lostAt) line(AMBER, '▲', 'PUTUS', `Koneksi terputus: ${reasonOf(reason)}`)
			lostAt ||= Date.now()
			return
		}
		lostAt = 0
		if (reason === 'stopped') return line(GRAY, '■', 'BERHENTI', 'Bot dihentikan')
		line(RED, '■', 'BERHENTI', codes && !everReady ? 'Tidak ada yang login. Jalankan ulang bot untuk mencoba lagi' : `Koneksi berhenti: ${reasonOf(reason)}`)
	})
	client.on('logout', () => line(RED, '✖', 'LOGOUT', 'Sesi sudah dihapus. Jalankan ulang bot untuk login lagi'))

	// ── Error ──────────────────────────────────────────────────
	const detail = (error: unknown) => {
		const e = error as Error
		const at = e?.stack?.split('\n').find(l => l.includes('at ') && !l.includes('node_modules') && !l.includes('node:'))
		return `${paint(RED, clean(String(e?.message ?? error), 200))}${at ? `\n${' '.repeat(12 + LABEL_WIDTH + 1)}${dim(clean(at, 120))}` : ''}`
	}
	client.on('error', (error, where) => {
		if (!where.startsWith('command ')) line(RED, '✖', 'ERROR', `${dim(clean(where, 40))}  ${detail(error)}`)
	})
	client.on('command', ({ message: m, name, ms, status, reason, error }) => {
		if (show === 'connection' && status !== 'error') return
		const command = `${m.prefix}${name}`
		const media = m.isMedia ? dim(` · ${TYPES[m.type]}`) : ''
		const from = async () => `${who(m)} ${dim(await placeOf(m))}${media}`
		if (status === 'ok') line(TEAL, '✔', 'COMMAND', async () => `${paint(TEAL, command)}  ${await from()}  ${dim(duration(ms))}`)
		else if (status === 'denied') line(AMBER, '−', 'DITOLAK', async () => `${paint(AMBER, command)}  ${await from()}  ${dim(clean(reason ?? '', 60))}`)
		else line(RED, '✖', 'GAGAL', async () => `${paint(RED, command)}  ${await from()}  ${detail(error)}`)
	})
	if (show !== 'all') return

	// ── Aktivitas ──────────────────────────────────────────────
	client.on('message', m => {
		if (m.fromMe || client.commands.match(m)) return
		const media = TYPES[m.type]
		const text = showText ? clean(m.response ? m.label : m.text, 80) : ''
		line(BLUE, '✉', 'PESAN', async () => `${who(m)} ${dim(await placeOf(m))}  ${media ? dim(`[${media}] `) : ''}${text || (media ? '' : dim(showText ? `[${m.type}]` : ''))}`.trimEnd())
	})
	client.on('members', ({ group, action, members }) => line(PURPLE, '◆', 'GRUP', async () => `${members.length} orang ${MEMBER_ACTIONS[action]} ${dim(`di ${await groupName(group)}`)}`))
	client.on('joinRequest', ({ group, phone }) => line(PURPLE, '◆', 'GRUP', async () => `${phone ? maskPhone(phone) : 'Seseorang'} minta masuk ${dim(`ke ${await groupName(group)}`)}`))
	client.on('call', ({ phone, isVideo }) => line(PINK, '☎', 'TELEPON', `${isVideo ? 'Panggilan video' : 'Panggilan'} dari ${phone ? maskPhone(phone) : 'nomor tersembunyi'}`))
}
