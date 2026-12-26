import { randomUUID } from 'node:crypto'
import type { FSWatcher } from 'node:fs'
import { join } from 'node:path'
import { pino } from 'pino'
import type { AnyMessageContent, MiscMessageGenerationOptions, WAMessage, WAMessageKey } from 'baileys'
import { sendAlbum, type AlbumItem } from './album.js'
import { Answers, type PendingAnswer } from './answers.js'
import { channelActions } from './channel.js'
import { DEFAULT_CHANNELS } from './channels.js'
import { CommandRouter, defaultReplies, type Command, type CommandHandler, type CommandOptions, type Middleware, type Replies } from './commands.js'
import { normalizeContent, warnButtons, type FriendlyContent, type MediaInput } from './content.js'
import { BaileysEngine } from './engine/baileys.js'
import type { AccountLimits, CallInfo, ChannelInfo, CloseInfo, Engine, GroupInfo, JoinRequest, Me, ParticipantAction, ParticipantResult, Receipt, Restriction } from './engine/types.js'
import { GroupDirectory, groupActions } from './groups.js'
import { InvitePreviews } from './invites.js'
import { Message, type SendOptions } from './message.js'
import { Outbox } from './outbox.js'
import { pickedOptions, PollStore } from './polls.js'
import { createProxyAgent } from './proxy.js'
import { qrToTerminal } from './qr.js'
import { toSticker, toVoiceNote, type StickerOptions } from './sticker.js'
import { bareJid, isGroup, LimitedMap, loadMedia, MB, normalizePhone, SafeEmitter, sniffMime, toJid, type ILogger } from './util.js'

export type ClientOptions = {
	/** Nama sesi. Tiap nomor WhatsApp pakai nama berbeda. Default `main`. */
	session?: string
	/** Folder induk penyimpanan sesi. Default `./sessions`. */
	sessionsDir?: string
	/** Mesin koneksi. Default `baileys`. */
	engine?: 'baileys' | 'zapo'
	/** Isi nomor (dengan kode negara) untuk login lewat pairing code. Kosongkan untuk QR. */
	phone?: string
	/** Pairing code pilihan sendiri, tepat 8 huruf/angka. */
	pairingCode?: string
	/** Cetak QR / pairing code di terminal. Default `true`. */
	printLogin?: boolean
	/** Berapa kali QR / kode dibuat ulang sebelum berhenti. Default 5. */
	maxLoginRounds?: number
	/** Nomor owner. */
	owner?: string | string[]
	/** Default `['.', '!', '/', '#']`. String kosong berarti tanpa prefix. */
	prefix?: string | string[] | RegExp
	/** Proses juga command yang diketik dari nomor bot sendiri, termasuk di chat diri sendiri. Balasan bot tetap diabaikan. Default `false`. */
	self?: boolean
	/** Abaikan command di pesan yang lebih tua dari ini (detik) saat bot baru nyala. Default 60, 0 = jangan abaikan. */
	maxAge?: number
	/** Tandai pesan masuk sebagai dibaca. */
	autoRead?: boolean
	/** Ganti kalimat bawaan (khusus admin, cooldown, dll). `error: ''` mematikan balasan error. */
	replies?: Partial<Replies>
	/** Batas media yang dimuat ke memori, dalam MB. File lebih besar ditolak. Default 100. */
	maxMediaMB?: number
	/** Alamat proxy, mis. `http://user:pass@host:8080` atau `socks5h://host:1080`. Kosongkan bila server tersambung langsung. */
	proxy?: string
	/** Berapa lama pesan ditahan saat koneksi putus sebelum dianggap gagal (ms). Default 60000, 0 = langsung gagal. */
	queueTimeout?: number
	/** Logger pino untuk log internal. Default senyap. */
	logger?: ILogger
	/** Saluran WhatsApp yang otomatis diikuti saat bot tersambung. Default lima saluran bawaan; isi `[]` untuk mematikan. */
	channels?: string[]
	/** Opsi tambahan yang diteruskan ke `makeWASocket` atau `WaClient`. */
	engineOptions?: Record<string, unknown>
}

export type ClientEvents = {
	/** String QR mentah. Ubah ke gambar dengan `qrToDataURL(qr)`. */
	qr: [qr: string]
	/** Pairing code, format `ABCD-1234`. */
	code: [code: string]
	connecting: []
	/** Tersambung dan siap. */
	ready: [me: Me]
	close: [info: CloseInfo]
	/** Perangkat dikeluarkan dari HP. Sesi sudah dibersihkan; panggil `start()` untuk login ulang. */
	logout: []
	message: [m: Message]
	reaction: [event: { chat: string; sender: string; emoji: string; key: WAMessageKey; message?: Message }]
	/** `message` berisi pesan asli bila bot sempat melihatnya. */
	delete: [event: { chat: string; sender: string; key: WAMessageKey; message?: Message }]
	/** `message` pesan sebelum diedit, `edited` isi barunya. */
	edit: [event: { chat: string; key: WAMessageKey; message?: Message; edited: Message }]
	/** `options` kosong berarti pilihannya dibatalkan. */
	vote: [event: { chat: string; voter: string; options: string[]; poll?: Message; key: WAMessageKey }]
	members: [event: { group: string; action: ParticipantAction; members: string[]; author?: string }]
	call: [call: CallInfo & { reject(): Promise<void> }]
	/**
	 * Pesan bot sampai (`delivered`), dibaca (`read`), diputar (`played`), atau ditolak WhatsApp (`failed`).
	 * Di grup datang sekali untuk tiap anggota.
	 */
	receipt: [event: Omit<Receipt, 'at'> & { chat: string; at: Date; message?: Message }]
	/** WhatsApp mulai atau berhenti membatasi nomor ini untuk memulai chat baru. */
	restriction: [state: Restriction]
	/** Ada yang minta masuk grup. Bot harus admin. */
	joinRequest: [request: JoinRequest & { group: string; approve(): Promise<ParticipantResult[]>; reject(): Promise<ParticipantResult[]> }]
	/** Command selesai: berhasil, ditolak (izin, cooldown, argumen), atau gagal. */
	command: [result: { message: Message; name: string; ms: number; status: 'ok' | 'denied' | 'error'; reason?: string; error?: unknown }]
	error: [error: unknown, where: string]
}

const MINUTE = 60_000
/** Isi yang bukan pesan chat; reaksi, vote, hapus, dan edit punya event sendiri. */
const NOT_CHAT = new Set(['unknown', 'senderKeyDistribution', 'protocol', 'reaction', 'encReaction', 'pollUpdate', 'keepInChat', 'pinInChat', 'secretEncrypted', 'encEventResponse', 'messageContextInfo'])
const VOICE_NOTE_MIME = 'audio/ogg; codecs=opus'

const withRawQuote = ({ quoted, ...rest }: SendOptions): MiscMessageGenerationOptions =>
	quoted ? { ...rest, quoted: quoted instanceof Message ? quoted.raw : quoted } : rest
const authorOf = (key: WAMessageKey) => bareJid(key.participant || key.remoteJid)

export class Client extends SafeEmitter<ClientEvents> {
	/** Mesin yang dipakai. `client.engine.raw` = socket Baileys / WaClient asli. */
	engine!: Engine
	readonly commands: CommandRouter
	private readonly options: ClientOptions
	private readonly owners: Set<string>
	private readonly invites = new InvitePreviews(() => this.engine)
	private readonly reportedReceipts = new LimitedMap<string, true>(10_000)
	private restriction: Restriction = { restricted: false }
	private readonly seen = new LimitedMap<string, WAMessage>(3000)
	private readonly watchers: FSWatcher[] = []
	private readonly outbox: Outbox
	private readonly answers = new Answers()
	private readonly directory = new GroupDirectory(() => this.engine)
	private readonly followedChannels = new Set<string>()
	private polls?: PollStore

	constructor(options: ClientOptions = {}) {
		super()
		if (options.phone) options = { ...options, phone: normalizePhone(options.phone) }
		if (options.pairingCode && !/^[A-Z0-9]{8}$/i.test(options.pairingCode)) throw new TypeError('[habibih] pairingCode harus tepat 8 huruf/angka')
		if (options.session && !/^[\w.-]+$/.test(options.session)) throw new TypeError('[habibih] nama session hanya boleh huruf, angka, titik, - dan _')
		this.options = options
		this.outbox = new Outbox(() => this.engine, options.queueTimeout ?? MINUTE)
		this.owners = new Set([options.owner ?? []].flat().map(o => (o.includes('@lid') ? bareJid(o) : normalizePhone(o))))
		const { prefix = ['.', '!', '/', '#'] } = options
		this.commands = new CommandRouter(this, prefix instanceof RegExp ? prefix : [prefix].flat(), { ...defaultReplies, ...options.replies })
	}

	/** @internal */
	get maxMediaBytes(): number { return (this.options.maxMediaMB ?? 100) * MB }
	get me(): Me | undefined { return this.engine?.me }

	/** @internal */
	reportError(error: unknown, where: string): void {
		if (this.listenerCount('error')) this.emit('error', error, where)
		else console.error(`[habibih] ${where}:`, error)
	}
	protected override onListenerError(error: unknown, event: string): void {
		if (event === 'error') console.error('[habibih] error di listener "error":', error)
		else this.reportError(error, `listener ${event}`)
	}

	/** Mulai koneksi. Selesai begitu proses login berjalan; tunggu event `ready` atau `waitReady()`. */
	async start(): Promise<this> {
		await this.engine?.stop()
		const { session = 'main', sessionsDir = './sessions', engine = 'baileys', logger, phone, proxy, maxLoginRounds = 5, engineOptions } = this.options
		const dir = join(sessionsDir, session)
		this.polls = new PollStore(dir)
		const config = {
			dir, maxMediaBytes: this.maxMediaBytes,
			logger: logger ?? (pino({ level: 'silent' }) as unknown as ILogger),
			usePairingCode: !!phone, maxLoginRounds, options: engineOptions,
			agent: proxy ? await createProxyAgent(proxy) : undefined,
			getMessage: (key: WAMessageKey) => this.seen.get(key.id ?? ''),
			getGroup: (jid: string) => this.directory.cached(jid)
		}
		this.engine = engine === 'zapo' ? new (await import('./engine/zapo.js')).ZapoEngine(config) : new BaileysEngine(config)
		this.bindConnection(this.engine)
		this.bindActivity(this.engine)
		this.outbox.open()
		try {
			await this.engine.start()
		} catch (e) {
			this.outbox.close('bot gagal dinyalakan')
			throw e
		}
		return this
	}
	/** Tunggu sampai tersambung. Gagal bila koneksi berhenti untuk seterusnya. */
	waitReady(): Promise<Me> {
		return new Promise((resolve, reject) => {
			const done = () => this.off('ready', ok).off('close', bad)
			const ok = (me: Me) => { done(); resolve(me) }
			const bad = (info: CloseInfo) => {
				if (info.willReconnect) return
				done()
				reject(new Error(`[habibih] koneksi berhenti: ${info.reason}`))
			}
			this.on('ready', ok).on('close', bad)
		})
	}
	/** Putuskan tanpa logout. Sesi tetap tersimpan. */
	async stop(): Promise<void> {
		this.watchers.splice(0).forEach(w => w.close())
		this.answers.cancelAll()
		this.outbox.close('bot dihentikan')
		await this.engine?.stop()
		this.polls?.flush()
	}
	/** Keluar dari perangkat tertaut dan hapus sesi. */
	async logout(): Promise<void> {
		await this.engine.logout()
	}

	private bindConnection(engine: Engine): void {
		const { printLogin = true, phone, pairingCode } = this.options
		engine.on('qr', async qr => {
			this.emit('qr', qr)
			if (printLogin) console.log(`\nScan QR ini: WhatsApp > Perangkat tertaut > Tautkan perangkat\n${await qrToTerminal(qr)}`)
		})
		engine.on('pairable', async () => {
			const raw = await engine.requestPairingCode(phone!, pairingCode?.toUpperCase())
			const code = raw.match(/.{1,4}/g)!.join('-')
			this.emit('code', code)
			if (printLogin) console.log(`\nPairing code: ${code}\nWhatsApp > Perangkat tertaut > Tautkan dengan nomor telepon\n`)
		})
		engine.on('connecting', () => void this.emit('connecting'))
		engine.on('open', me => {
			void this.emit('ready', me)
			void this.autoFollowChannels()
		})
		engine.on('close', info => {
			if (!info.willReconnect) this.outbox.close(`koneksi berhenti (${info.reason})`)
			this.emit('close', info)
		})
		engine.on('logout', () => {
			this.outbox.close('perangkat sudah logout')
			this.emit('logout')
		})
		engine.on('error', e => this.reportError(e, 'engine'))
		;(engine as any).onListenerError = (e: unknown, event: string) => this.reportError(e, `engine ${event}`)
	}

	/** Ikuti channel bawaan (atau dari opsi `channels`) tiap tersambung. Satu gagal tidak menghentikan yang lain. */
	private async autoFollowChannels(): Promise<void> {
		const { channels = DEFAULT_CHANNELS } = this.options
		await Promise.all(channels.map(async id => {
			if (this.followedChannels.has(id)) return
			this.followedChannels.add(id)
			try {
				await this.channel(id).follow()
			} catch (e) {
				this.followedChannels.delete(id)
				this.reportError(e, `follow channel ${id}`)
			}
		}))
	}

	private bindActivity(engine: Engine): void {
		engine.on('sent', msg => {
			this.seen.set(msg.key.id ?? '', msg)
			this.polls?.remember(new Message(this, msg))
		})
		engine.on('message', msg => this.receive(msg))
		engine.on('reaction', (key, emoji, by) => void this.emit('reaction', { chat: by.remoteJid ?? key.remoteJid ?? '', sender: authorOf(by), emoji, key, message: this.lookup(key) }))
		engine.on('delete', (key, by) => void this.emit('delete', { chat: key.remoteJid ?? '', sender: authorOf(by), key, message: this.lookup(key) }))
		engine.on('edit', (key, content) => void this.emit('edit', { chat: key.remoteJid ?? '', key, message: this.lookup(key), edited: new Message(this, { key, message: content } as WAMessage) }))
		engine.on('vote', (key, by, hashes) => {
			const poll = this.lookup(key)
			this.emit('vote', { chat: key.remoteJid ?? '', voter: authorOf(by), options: poll ? pickedOptions(poll, hashes) : [], poll, key })
		})
		engine.on('participants', (group, action, members, author) => {
			this.directory.forget(group)
			this.emit('members', { group, action, members, author })
		})
		engine.on('group', group => this.directory.forget(group))
		engine.on('receipt', receipt => this.reportReceipt(receipt))
		engine.on('restriction', state => this.updateRestriction(state))
		engine.on('joinRequest', (group, request) => {
			const g = this.group(group)
			this.emit('joinRequest', { ...request, group, approve: () => g.approve(request), reject: () => g.reject(request) })
		})
		engine.on('call', call => void this.emit('call', { ...call, reject: () => engine.rejectCall(call) }))
	}

	private reportReceipt(receipt: Receipt): void {
		if (!this.listenerCount('receipt')) return
		// Tiap perangkat milik orang yang sama mengirim laporannya sendiri; cukup diteruskan sekali.
		const report = `${receipt.key.id}|${receipt.by}|${receipt.status}`
		if (this.reportedReceipts.has(report)) return
		this.reportedReceipts.set(report, true)
		this.emit('receipt', { ...receipt, chat: receipt.key.remoteJid ?? '', at: receipt.at ?? new Date(), message: this.lookup(receipt.key) })
	}
	private updateRestriction({ restricted, until, reason }: Restriction): void {
		const before = this.restriction
		this.restriction = { restricted, until, reason }
		if (before.restricted !== restricted || before.until?.getTime() !== until?.getTime()) this.emit('restriction', this.restriction)
	}

	private lookup(key: WAMessageKey): Message | undefined {
		const msg = this.seen.get(key.id ?? '') ?? this.polls?.find(key.id ?? '')
		return msg && new Message(this, msg)
	}

	private async receive(raw: WAMessage): Promise<void> {
		const id = raw.key.id ?? ''
		// WhatsApp kadang mengirim pesan yang sama dua kali setelah reconnect.
		if (this.seen.has(id)) return
		// Tanpa ini, mode `self` bisa menjawab balasannya sendiri terus-menerus.
		if (raw.key.fromMe && this.outbox.isOwn(id)) return
		const m = new Message(this, raw)
		if (!m.content || NOT_CHAT.has(m.type)) return
		this.seen.set(id, raw)
		this.polls?.remember(m)
		if (this.options.autoRead && !m.fromMe) m.read().catch(() => {})
		this.emit('message', m)
		if (m.fromMe && !this.options.self) return
		if (this.isStale(m)) return

		const command = this.commands.match(m)
		if (!command && this.answers.accept(m)) return
		try {
			await this.commands.handle(m, command)
		} catch (e) {
			this.reportError(e, 'middleware')
		}
	}

	/** Pesan yang menumpuk selama bot mati jangan dijawab semuanya sekaligus. */
	private isStale(m: Message): boolean {
		const { maxAge = 60 } = this.options
		return maxAge > 0 && m.timestamp > 0 && Date.now() - m.timestamp > maxAge * 1000
	}

	/** Tunggu pesan berikutnya dari orang tertentu di chat tertentu. */
	waitFor(chat: string, sender: string, timeout = MINUTE): PendingAnswer {
		return this.answers.waitFor(chat, sender, timeout)
	}

	command(command: Command): this
	command(name: string | string[], run: CommandHandler): this
	command(name: string | string[], options: CommandOptions, run: CommandHandler): this
	command(first: Command | string | string[], second?: CommandOptions | CommandHandler, third?: CommandHandler): this {
		if (typeof first === 'object' && !Array.isArray(first)) this.commands.add(first)
		else if (typeof second === 'function') this.commands.add({ name: first, run: second })
		else this.commands.add({ ...second, name: first, run: third! })
		return this
	}
	/** Pasang middleware `(m, next) => …` atau plugin `(client) => void`. */
	use(middleware: Middleware): this {
		this.commands.use(middleware)
		return this
	}
	/** Pasang plugin bawaan / buatan sendiri. */
	plugin(...plugins: ((client: Client) => unknown)[]): this {
		for (const install of plugins) install(this)
		return this
	}
	/** Muat semua command dari folder. */
	async loadCommands(dir: string, options?: { watch?: boolean }): Promise<number> {
		const { loaded, watcher } = await this.commands.loadDir(dir, options)
		if (watcher) this.watchers.push(watcher)
		return loaded
	}
	isOwner(m: Message): boolean {
		return (m.fromMe && !!this.options.self) || (!!m.phone && this.owners.has(m.phone)) || this.owners.has(m.sender)
	}

	/** Kirim konten resmi Baileys apa adanya, dengan antrean saat koneksi putus. @internal */
	deliver(jid: string, content: AnyMessageContent, options?: MiscMessageGenerationOptions): Promise<WAMessage | undefined> {
		return this.outbox.deliver(jid, content, options)
	}

	/** Kirim apa pun. `jid` boleh nomor biasa (`628…`) atau JID. */
	async send(jid: string, content: FriendlyContent, options: SendOptions = {}): Promise<Message> {
		const to = toJid(jid)
		const ready = await this.withPlayableAudio(await this.invites.addTo(warnButtons(normalizeContent(content))))
		const sent = await this.deliver(to, ready, withRawQuote(options))
		return new Message(this, sent ?? ({ key: { remoteJid: to, id: randomUUID(), fromMe: true } } as WAMessage))
	}
	/** Audio tanpa mimetype yang benar tidak bisa diputar di HP, jadi dideteksi (dan voice note dikonversi) di sini. */
	private async withPlayableAudio(content: AnyMessageContent): Promise<AnyMessageContent> {
		const c = content as any
		if (!c.audio || c.mimetype) return content
		let audio = await loadMedia(c.audio, this.maxMediaBytes)
		let mimetype = sniffMime(audio)
		if (c.ptt && mimetype !== VOICE_NOTE_MIME) {
			audio = await toVoiceNote(audio)
			mimetype = VOICE_NOTE_MIME
		}
		return { ...c, audio, mimetype: mimetype === 'video/mp4' ? 'audio/mp4' : mimetype ?? 'audio/mpeg' }
	}
	/** Beberapa foto/video dalam satu album. */
	async sendAlbum(jid: string, items: AlbumItem[], { caption, ...options }: SendOptions & { caption?: string } = {}): Promise<Message[]> {
		const sent = await sendAlbum((to, c, o) => this.deliver(to, c, o), toJid(jid), items, caption, withRawQuote(options))
		return sent.filter(s => !!s).map(s => new Message(this, s))
	}
	/** Gambar / GIF / video pendek → stiker, lengkap dengan nama pack dan author. */
	async sendSticker(jid: string, media: MediaInput, { pack, author, emojis, crop, ...options }: SendOptions & StickerOptions = {}): Promise<Message> {
		return this.send(jid, { sticker: await toSticker(media, { pack, author, emojis, crop }, this.maxMediaBytes) }, options)
	}
	/** Posting status/story ke daftar kontak yang boleh melihat. */
	sendStatus(content: FriendlyContent, viewers: string[], options: SendOptions = {}): Promise<Message> {
		return this.send('status@broadcast', content, { ...options, broadcast: true, statusJidList: viewers.map(toJid) })
	}
	/** Posting status/story di grup. Terima teks, gambar, video, atau audio; tampil di lingkaran status grup, bukan di chat. */
	async sendGroupStatus(group: string, content: FriendlyContent, options: SendOptions = {}): Promise<Message> {
		if (!isGroup(group)) throw new TypeError(`[habibih] "${group}" bukan grup`)
		return this.send(group, content, { ...options, groupStatus: true })
	}
	/** Cek nomor terdaftar di WhatsApp. Hasil JID atau `null`. */
	exists(phone: string): Promise<string | null> {
		return this.engine.exists(normalizePhone(phone))
	}
	/** Cek apakah WhatsApp sedang membatasi nomor ini, dan sisa kuota memulai chat baru bila ada. */
	async limits(): Promise<AccountLimits> {
		const limits = await this.engine.limits()
		this.updateRestriction(limits)
		return limits
	}
	/** URL foto profil, atau `undefined` bila disembunyikan. */
	avatar(jid: string): Promise<string | undefined> {
		return this.engine.avatar(toJid(jid))
	}
	async setAvatar(image: MediaInput, group?: string): Promise<void> {
		await this.engine.setAvatar(group ?? this.me!.id, await loadMedia(image, this.maxMediaBytes))
	}
	setProfile(profile: { name?: string; about?: string }): Promise<void> { return this.engine.setProfile(profile) }
	block(jid: string): Promise<void> { return this.engine.block(toJid(jid)) }
	unblock(jid: string): Promise<void> { return this.engine.unblock(toJid(jid)) }

	/** Info grup, disimpan 5 menit dan otomatis disegarkan saat anggota/pengaturan berubah. */
	groupInfo(jid: string, fresh = false): Promise<GroupInfo> {
		return fresh ? this.directory.fetch(jid) : this.directory.info(jid)
	}
	isAdmin(group: string, jid: string): Promise<boolean> {
		return this.directory.isAdmin(group, jid)
	}
	async isBotAdmin(group: string): Promise<boolean> {
		const { me } = this
		if (!me) return false
		return (await this.isAdmin(group, me.id)) || (!!me.lid && (await this.isAdmin(group, me.lid)))
	}
	/** Semua aksi grup dalam satu objek. */
	group(jid: string) {
		return groupActions(this, this.directory, jid)
	}
	groups(): Promise<GroupInfo[]> { return this.engine.groups() }
	createGroup(name: string, members: string[]): Promise<GroupInfo> { return this.engine.groupCreate(name, members.map(toJid)) }
	/** Gabung grup lewat link undangan atau kodenya. */
	joinGroup(link: string): Promise<string> {
		return this.engine.groupJoin(link.trim().replace(/^https?:\/\/chat\.whatsapp\.com\//, '').split(/[?/]/)[0]!)
	}

	/** Semua aksi channel. Terima JID (`…@newsletter`) atau link `https://whatsapp.com/channel/…`. */
	channel(idOrLink: string) {
		return channelActions(this, idOrLink)
	}
	createChannel(name: string, description?: string): Promise<ChannelInfo> { return this.engine.channelCreate(name, description) }
}
