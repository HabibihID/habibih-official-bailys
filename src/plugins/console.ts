import type { Client } from '../client.js'
import type { Message } from '../message.js'
import { LimitedMap, phoneOf } from '../util.js'
import type { ARTS } from './art.js'
import { composeGreeting } from './greeting.js'
import { cleanText, COLOR, createPainter, formatDuration, maskPhone, supportsColor, type Painter } from './terminal.js'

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

const CLOSE_REASONS: Record<string, string> = {
	connectionClosed: 'koneksi ditutup', connectionLost: 'jaringan hilang', timedOut: 'tidak ada respons dari WhatsApp', unavailableService: 'server WhatsApp sibuk',
	badSession: 'gangguan pada sesi', connectionReplaced: 'sesi ini dipakai di tempat lain', loggedOut: 'dikeluarkan dari HP', forbidden: 'nomor diblokir WhatsApp',
	multideviceMismatch: 'versi perangkat tidak cocok', stream_error_replaced: 'sesi ini dipakai di tempat lain', stream_error_device_removed: 'dikeluarkan dari HP'
}
/** WhatsApp selalu memutus sekali setelah login pertama; itu bukan gangguan. */
const RESTART_AFTER_LOGIN = new Set(['restartRequired', 'stream_error_force_login'])
const TYPE_NAMES: Record<string, string> = {
	image: 'gambar', video: 'video', audio: 'audio', document: 'dokumen', sticker: 'stiker', poll: 'poll', location: 'lokasi', contact: 'kontak', contactsArray: 'kontak', event: 'acara', button: 'tombol', list: 'pilihan list'
}
const MEMBER_ACTIONS = { add: 'masuk', remove: 'keluar', promote: 'jadi admin', demote: 'bukan admin lagi' }
const LABEL_WIDTH = 12
const DETAIL_INDENT = ' '.repeat(12 + LABEL_WIDTH + 1)
const GROUP_NAME_TIMEOUT_MS = 1500

const closeReason = (reason: string) => CLOSE_REASONS[reason] ?? cleanText(reason, 60)

/** Menulis baris log berurutan, walau sebagian isinya harus menunggu data dari WhatsApp. */
class LogWriter {
	private readonly clock: Intl.DateTimeFormat
	private readonly groupNames = new LimitedMap<string, string>(500)
	private tail: Promise<void> = Promise.resolve()

	constructor(private readonly client: Client, readonly painter: Painter, private readonly write: (line: string) => void, timeZone?: string) {
		this.clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone })
	}

	line(color: keyof typeof COLOR, icon: string, label: string, text: string | Promise<string>): void {
		const { paint, bold, dim } = this.painter
		const time = this.clock.format(new Date())
		this.enqueue(async () => [`${dim(time)}  ${paint(COLOR[color], icon)} ${bold(paint(COLOR[color], label.padEnd(LABEL_WIDTH)))} ${await text}`])
	}
	enqueue(compose: () => Promise<string[]>): void {
		this.tail = this.tail.then(async () => (await compose()).forEach(l => this.write(l))).catch(() => {})
	}

	/** `Budi di Info Toko · gambar` */
	async origin(m: Message): Promise<string> {
		const { paint, dim } = this.painter
		const name = m.raw.pushName || (m.phone ? maskPhone(m.phone) : 'tanpa nama')
		return `${paint(COLOR.white, cleanText(name, 20))} ${dim(await this.placeOf(m))}`
	}
	async groupName(jid: string): Promise<string> {
		if (!this.groupNames.has(jid)) {
			const name = this.client.groupInfo(jid).then(g => g.name, () => 'grup')
			const fallback = new Promise<string>(r => setTimeout(r, GROUP_NAME_TIMEOUT_MS, 'grup').unref())
			this.groupNames.set(jid, await Promise.race([name, fallback]))
		}
		return cleanText(this.groupNames.get(jid)!, 24)
	}
	private async placeOf(m: Message): Promise<string> {
		if (m.isGroup) return `di ${await this.groupName(m.chat)}`
		if (m.isStatus) return 'status'
		return m.isChannel ? 'channel' : 'chat pribadi'
	}

	/** Pesan error beserta baris kode pertama yang bukan milik library. */
	errorDetail(error: unknown): string {
		const { paint, dim } = this.painter
		const { message, stack } = (error ?? {}) as Partial<Error>
		const location = stack?.split('\n').find(l => l.includes('at ') && !l.includes('node_modules') && !l.includes('node:'))
		return `${paint(COLOR.red, cleanText(String(message ?? error), 200))}${location ? `\n${DETAIL_INDENT}${dim(cleanText(location, 120))}` : ''}`
	}
}

const logConnection = (client: Client, log: LogWriter) => {
	const { dim, bold } = log.painter
	let everReady = false
	let justLoggedIn = false
	let lostAt = 0
	let attempts = 0
	let loginCodes = 0

	const logLoginCode = (label: string, firstText: string, renewedText: string) => () => {
		loginCodes++
		log.line('purple', '▣', label, loginCodes === 1 ? firstText : `${renewedText} ${dim(`(ke-${loginCodes})`)}`)
	}
	client.on('qr', logLoginCode('SCAN QR', 'Menunggu QR di-scan dari HP', 'QR lama kedaluwarsa, ini yang baru'))
	client.on('code', logLoginCode('KODE', 'Masukkan pairing code di HP', 'Kode lama kedaluwarsa, ini yang baru'))
	client.on('connecting', () => {
		if (lostAt) log.line('amber', '↻', 'SAMBUNG', `Mencoba menyambung ulang ${dim(`(percobaan ke-${++attempts})`)}`)
		else if (!justLoggedIn) log.line('blue', '◌', 'MENGHUBUNGI', 'Membuka koneksi ke WhatsApp')
	})
	client.on('ready', me => {
		const account = `${bold(maskPhone(phoneOf(me.id) ?? ''))}${me.name && me.name !== '~' ? dim(` (${cleanText(me.name, 24)})`) : ''}`
		if (lostAt) log.line('green', '●', 'PULIH', `Tersambung lagi sebagai ${account} ${dim(`· terputus ${formatDuration(Date.now() - lostAt)}`)}`)
		else log.line('green', '●', 'TERSAMBUNG', `Bot aktif sebagai ${account}`)
		everReady = true
		justLoggedIn = false
		lostAt = attempts = loginCodes = 0
	})

	const logDrop = (reason: string) => {
		if (RESTART_AFTER_LOGIN.has(reason)) {
			justLoggedIn = true
			log.line('teal', '✔', 'TERTAUT', 'Login berhasil, memuat sesi baru')
		} else if (loginCodes && !everReady) {
			log.line('amber', '▲', 'KEDALUWARSA', 'Belum ada yang login, membuat kode baru')
		} else if (!lostAt) {
			lostAt = Date.now()
			log.line('amber', '▲', 'PUTUS', `Koneksi terputus: ${closeReason(reason)}`)
		}
	}
	const logStop = (reason: string) => {
		lostAt = 0
		if (reason === 'stopped') log.line('gray', '■', 'BERHENTI', 'Bot dihentikan')
		else if (loginCodes && !everReady) log.line('red', '■', 'BERHENTI', 'Tidak ada yang login. Jalankan ulang bot untuk mencoba lagi')
		else log.line('red', '■', 'BERHENTI', `Koneksi berhenti: ${closeReason(reason)}`)
	}
	client.on('close', ({ reason, willReconnect }) => (willReconnect ? logDrop(reason) : logStop(reason)))
	client.on('restriction', ({ restricted, until }) => {
		if (!restricted) return log.line('green', '●', 'NORMAL', 'Pembatasan memulai chat baru sudah dicabut')
		const duration = until ? ` selama ${formatDuration(until.getTime() - Date.now())}` : ''
		log.line('red', '▲', 'DIBATASI', `WhatsApp melarang nomor ini memulai chat baru${duration}`)
	})
	client.on('logout', () => log.line('red', '✖', 'LOGOUT', 'Sesi sudah dihapus. Jalankan ulang bot untuk login lagi'))
}

const logErrors = (client: Client, log: LogWriter) => {
	const { paint, dim } = log.painter
	client.on('error', (error, where) => {
		// Kegagalan command dicatat di bawah, lengkap dengan pengirimnya.
		if (!where.startsWith('command ')) log.line('red', '✖', 'ERROR', `${dim(cleanText(where, 40))}  ${log.errorDetail(error)}`)
	})
	client.on('command', ({ message: m, name, status, error }) => {
		if (status === 'error') log.line('red', '✖', 'GAGAL', log.origin(m).then(from => `${paint(COLOR.red, m.prefix + name)}  ${from}${mediaNote(m, log)}  ${log.errorDetail(error)}`))
	})
}
const mediaNote = (m: Message, { painter }: LogWriter) => (m.isMedia ? painter.dim(` · ${TYPE_NAMES[m.type]}`) : '')

const logCommands = (client: Client, log: LogWriter) => {
	const { paint, dim } = log.painter
	client.on('command', ({ message: m, name, ms, status, reason = '' }) => {
		const describe = async (color: keyof typeof COLOR, note: string) => `${paint(COLOR[color], m.prefix + name)}  ${await log.origin(m)}${mediaNote(m, log)}  ${dim(note)}`
		if (status === 'ok') log.line('teal', '✔', 'COMMAND', describe('teal', formatDuration(ms)))
		if (status === 'denied') log.line('amber', '−', 'DITOLAK', describe('amber', cleanText(reason, 60)))
	})
}

const logActivity = (client: Client, log: LogWriter, showText: boolean) => {
	const { dim } = log.painter
	const describeBody = (m: Message) => {
		const typeName = TYPE_NAMES[m.type]
		const text = showText ? cleanText(m.response ? m.label : m.text, 80) : ''
		if (typeName) return `${dim(`[${typeName}]`)} ${text}`
		return text || (showText ? dim(`[${m.type}]`) : '')
	}
	client.on('message', m => {
		if (m.fromMe || client.commands.match(m)) return
		log.line('blue', '✉', 'PESAN', log.origin(m).then(from => `${from}  ${describeBody(m)}`.trimEnd()))
	})
	client.on('members', ({ group, action, members }) =>
		log.line('purple', '◆', 'GRUP', log.groupName(group).then(name => `${members.length} orang ${MEMBER_ACTIONS[action]} ${dim(`di ${name}`)}`)))
	client.on('joinRequest', ({ group, phone }) =>
		log.line('purple', '◆', 'GRUP', log.groupName(group).then(name => `${phone ? maskPhone(phone) : 'Seseorang'} minta masuk ${dim(`ke ${name}`)}`)))
	client.on('call', ({ phone, isVideo }) =>
		log.line('pink', '☎', 'TELEPON', `${isVideo ? 'Panggilan video' : 'Panggilan'} dari ${phone ? maskPhone(phone) : 'nomor tersembunyi'}`))
}

/** Log terminal yang rapi: layar awal dengan ASCII art, status koneksi lengkap, command, dan pesan. */
export const consoleLog = ({ art = 'robot', title = 'HABIBIH', show = 'all', showText = true, timeZone, color = supportsColor(), write = console.log }: ConsoleLogOptions = {}) => (client: Client) => {
	const log = new LogWriter(client, createPainter(color), write, timeZone)
	client.once('connecting', () => log.enqueue(() => composeGreeting(client, log.painter, title, art)))
	logConnection(client, log)
	logErrors(client, log)
	if (show !== 'connection') logCommands(client, log)
	if (show === 'all') logActivity(client, log, showText)
}
