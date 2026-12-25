import {
	buildInteractiveContent, buildListMessage, generateWAMessageContent, replyButtonsToInteractive, wrapGroupStatusMessage,
	type AnyMessageContent, type InteractiveMediaPreparer, type MiscMessageGenerationOptions, type WAMessage, type WAMessageContent, type WAMessageKey
} from 'baileys'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { BinaryNode, WaClient, WaGroupMetadata, WaIncomingMessageEvent, WaNewsletterMetadata, WaSendMessageContent, WaSendMessageOptions } from 'zapo-js'
import type { MediaInput } from '../content.js'
import { bareJid, collect, isGroup, isLid, isPn, LimitedMap, loadMedia, sniffMime, type ILogger } from '../util.js'
import { toImage, toSticker } from '../sticker.js'
import { Engine, type CallInfo, type ChannelAction, type ChannelInfo, type EngineConfig, type GroupInfo, type Me, type ParticipantAction } from './types.js'

type SendOptions = { -readonly [K in keyof WaSendMessageOptions]: WaSendMessageOptions[K] }

const MEDIA_KINDS = ['image', 'video', 'audio', 'document', 'sticker'] as const
const DEFAULT_MIME = { image: 'image/jpeg', video: 'video/mp4', audio: 'audio/mpeg', document: 'application/octet-stream', sticker: 'image/webp' }
const ALBUM_CHILD = 1
const SECRET_TTL = 30 * 24 * 60 * 60_000

const toGroupInfo = (g: WaGroupMetadata): GroupInfo => ({
	id: g.jid, name: g.subject, desc: g.desc, owner: g.ownerPhoneNumber ?? g.owner, announce: g.announce, locked: g.restrict, raw: g,
	participants: g.participants.map(p => ({
		id: p.jid,
		lid: isLid(p.jid) ? p.jid : p.lid,
		pn: isPn(p.jid) ? p.jid : p.phoneNumber,
		admin: p.isAdmin || p.isSuperAdmin,
		superadmin: p.isSuperAdmin
	}))
})

const toChannelInfo = (c: WaNewsletterMetadata): ChannelInfo => ({
	id: c.jid, name: c.name ?? '', description: c.description || undefined, followers: c.subscribersCount,
	link: c.invite && `https://whatsapp.com/channel/${c.invite}`, role: c.viewerRole, verified: c.verification === 'VERIFIED', raw: c
})
const childOf = (node: BinaryNode | undefined, tag: string) => (Array.isArray(node?.content) ? (node.content as BinaryNode[]).find(n => n.tag === tag) : undefined)
const phoneOf = (...jids: (string | undefined)[]) => {
	const pn = jids.find(isPn)
	return pn && bareJid(pn).split('@')[0]
}

const toWAMessage = (e: WaIncomingMessageEvent): WAMessage =>
	({ key: { ...e.key }, message: e.message, pushName: e.pushName, messageTimestamp: e.timestampSeconds }) as unknown as WAMessage

/** Logger zapo memakai urutan (pesan, konteks); pino memakai (konteks, pesan). */
const adaptLogger = (log: ILogger): any => {
	const level = (name: 'trace' | 'debug' | 'info' | 'warn' | 'error') => (msg: string, ctx?: unknown) => log[name](ctx ?? {}, msg)
	return { level: log.level, trace: level('trace'), debug: level('debug'), info: level('info'), warn: level('warn'), error: level('error'), child: (o: any) => adaptLogger(log.child(o)) }
}

export class ZapoEngine extends Engine {
	readonly name = 'zapo'
	raw!: WaClient
	private store?: { destroy?(): Promise<void> }
	private stopping = false
	private attempt = 0
	private rounds = 0
	private timer?: NodeJS.Timeout
	private watcher?: NodeJS.Timeout
	/** Status terakhir yang sudah diumumkan. */
	private online = false
	/** Isi pesan yang sedang dikirim; zapo hanya mengembalikan ID-nya. */
	private readonly outgoing = new LimitedMap<string, WAMessageContent>(200)

	constructor(private readonly config: EngineConfig) {
		super()
	}

	get me(): Me | undefined {
		const c = this.raw?.getCredentials()
		return c?.meJid ? { id: bareJid(c.meJid), lid: c.meLid ? bareJid(c.meLid) : undefined, name: c.meDisplayName ?? undefined } : undefined
	}

	get connected(): boolean {
		return !!this.raw?.getState().connected && !!this.me
	}

	async start() {
		this.stopping = false
		this.rounds = this.attempt = 0
		const [zapo, sqlite] = await Promise.all([import('zapo-js'), import('@zapo-js/store-sqlite')]).catch(e => {
			throw new Error('[habibih] mesin zapo butuh paket tambahan: npm i zapo-js @zapo-js/store-sqlite better-sqlite3', { cause: e })
		})
		const { agent } = this.config
		await mkdir(this.config.dir, { recursive: true })
		const db = 'sqlite' as const
		const backend = sqlite.createSqliteStore({ path: join(this.config.dir, 'zapo.sqlite'), cacheTtlMs: { messageSecretMs: SECRET_TTL } })
		const messageSecret: typeof backend.caches.messageSecret = sessionId => {
			const secrets = backend.caches.messageSecret(sessionId)
			// zapo mengosongkan cache ini tiap ditutup. Dibiarkan utuh; saat logout seluruh file database dihapus.
			secrets.clear = async () => {}
			return secrets
		}
		const store = zapo.createStore({
			backends: { sqlite: { ...backend, caches: { ...backend.caches, messageSecret } } },
			providers: { auth: db, signal: db, preKey: db, session: db, identity: db, senderKey: db, appState: db, privacyToken: db, messages: 'none', threads: 'none', contacts: 'none' },
			// Kunci pembuka suara poll & reaksi terenkripsi; disimpan supaya tetap terbaca setelah restart.
			cacheProviders: { messageSecret: db }
		})
		this.store = store as any
		this.raw = new zapo.WaClient(
			{ history: { enabled: false }, recoverFromClientTooOld: true, ...(agent ? { proxy: { ws: agent, mediaUpload: agent, mediaDownload: agent } } : {}), ...this.config.options, store, sessionId: 'default' } as any,
			adaptLogger(this.config.logger)
		) as WaClient
		this.bind(this.raw)
		this.connect()
	}

	private connect() {
		this.emit('connecting')
		// Kegagalan setelah socket terbuka juga datang lewat event `connection`; retry() mengabaikan panggilan ganda.
		this.raw.connect().catch(e => {
			if (!this.stopping && !this.timer) this.closed({ reason: String(e?.message ?? e), final: false })
		})
	}

	private opened() {
		this.attempt = this.rounds = 0
		clearTimeout(this.timer)
		this.timer = undefined
		if (!this.me || this.online) return
		this.online = true
		this.emit('open', this.me)
		// zapo menyambung ulang sendiri tanpa event saat jaringan putus, jadi statusnya dipantau di sini.
		this.watcher ??= setInterval(() => {
			const { connected } = this
			if (this.stopping || this.timer || connected === this.online) return
			if (connected) return this.opened()
			this.online = false
			this.emit('close', { reason: 'connectionLost', willReconnect: true })
			this.emit('connecting')
		}, 500)
	}

	private closed({ reason, code, final }: { reason: string; code?: number; final: boolean }) {
		if (this.timer) return
		this.online = false
		const paired = !!this.me
		const retry = !this.stopping && !final && (paired || ++this.rounds < this.config.maxLoginRounds)
		if (retry) {
			const delay = Math.min(30_000, 1000 * 2 ** Math.min(this.attempt++, 5)) + Math.random() * 250
			this.timer = setTimeout(() => {
				this.timer = undefined
				this.connect()
			}, delay)
		}
		this.emit('close', { reason: this.stopping ? 'stopped' : reason, code, willReconnect: retry })
	}

	private bind(client: WaClient) {
		let codeAsked = false
		client.on('auth_qr', ({ qr }) => {
			if (!this.config.usePairingCode) this.emit('qr', qr)
			else if (!codeAsked) {
				codeAsked = true
				this.emit('pairable')
			}
		})
		client.on('connection', async e => {
			if (e.status === 'open') {
				return this.opened()
			}
			codeAsked = false
			const final = e.isLogout || e.reason === 'stream_error_replaced' || e.reason === 'client_disconnected'
			this.closed({ reason: e.reason, code: typeof e.code === 'number' ? e.code : undefined, final })
			if (e.isLogout && !this.stopping) {
				await this.release(true).catch(err => this.emit('error', err))
				this.emit('logout')
			}
		})
		client.on('message', e => {
			const reaction = e.message?.reactionMessage
			if (reaction) return void this.emit('reaction', reaction.key as WAMessageKey, reaction.text ?? '', e.key as WAMessageKey)
			if (e.message) this.emit('message', toWAMessage(e))
		})
		client.on('message_send', e => {
			if (!e.id) return
			this.outgoing.set(e.id, e.message as WAMessageContent)
			this.emit('sent', { key: { remoteJid: e.to, id: e.id, fromMe: true }, message: e.message, messageTimestamp: Math.floor(Date.now() / 1000) } as unknown as WAMessage)
		})
		client.on('message_protocol', e => {
			const p = e.protocolMessage
			const target = { ...e.key, id: p.key?.id ?? '' } as WAMessageKey
			if (p.type === 0 || (p.type == null && p.key)) this.emit('delete', target, e.key as WAMessageKey)
			else if (p.editedMessage) this.emit('edit', target, p.editedMessage as WAMessageContent)
		})
		client.on('message_addon', e => {
			const target = { ...e.key, id: e.targetMessageId } as WAMessageKey
			const d = e.decrypted
			if (d.kind === 'reaction') this.emit('reaction', target, d.reaction.text ?? '', e.key as WAMessageKey)
			else if (d.kind === 'message_edit') this.emit('edit', target, d.message as WAMessageContent)
			else if (d.kind === 'poll_vote') this.emit('vote', target, e.key as WAMessageKey, [...(d.pollVote.selectedOptions ?? [])] as Uint8Array[])
		})
		client.on('group', e => {
			if (!e.groupJid) return
			if (['add', 'remove', 'promote', 'demote'].includes(e.action)) {
				this.emit('participants', e.groupJid, e.action as ParticipantAction, (e.participants ?? []).flatMap(p => p.jid ?? []), e.authorJid)
			} else if (e.action === 'created_membership_requests') {
				const requests = e.membershipRequests?.length ? e.membershipRequests : [{ jid: e.authorJid, phoneJid: undefined }]
				for (const r of requests) {
					const jid = r.jid ?? r.phoneJid
					if (jid) this.emit('joinRequest', e.groupJid, { jid, phone: phoneOf(r.phoneJid, jid), at: new Date(), method: e.requestMethod })
				}
			} else this.emit('group', e.groupJid)
		})
		client.on('call', e => {
			if (e.type !== 'offer' || e.offline || !e.callId) return
			const from = e.callCreatorJid ?? e.chatJid ?? ''
			const pn = e.callerPnJid ?? (isPn(from) ? from : undefined)
			this.emit('call', { id: e.callId, from, phone: pn && bareJid(pn).split('@')[0], isVideo: e.isVideo, isGroup: !!e.groupJid })
		})
		client.on('debug_client_error', ({ error }) => this.config.logger.warn({ error }, 'zapo client error'))
	}

	private async release(clear = false) {
		clearInterval(this.watcher)
		this.watcher = undefined
		clearTimeout(this.timer)
		this.timer = undefined
		await this.raw?.disconnect().catch(() => {})
		await this.store?.destroy?.().catch(() => {})
		this.store = undefined
		if (clear) await Promise.all(['', '-wal', '-shm'].map(s => rm(join(this.config.dir, 'zapo.sqlite') + s, { force: true })))
	}
	async stop() {
		this.stopping = true
		await this.release()
	}
	async logout() {
		this.stopping = true
		await this.raw.logout().catch(() => {})
		await this.release(true)
		this.emit('logout')
	}
	requestPairingCode(phone: string, custom?: string) {
		return this.raw.auth.requestPairingCode(phone, true, custom)
	}

	private load(media: MediaInput) {
		return loadMedia(media, this.config.maxMediaBytes)
	}

	/** Isi postingan status grup. Bungkusnya harus dibuat sendiri karena zapo belum punya tipe khusus. */
	private async groupStatus(c: any, options: MiscMessageGenerationOptions): Promise<WaSendMessageContent> {
		let message: any
		const kind = (['image', 'video', 'audio'] as const).find(k => c[k])
		if (kind) {
			const media = await this.load(c[kind])
			const mimetype = c.mimetype ?? sniffMime(media) ?? DEFAULT_MIME[kind]
			const up = await this.raw.message.upload(media as any, { type: kind === 'audio' && c.ptt ? 'ptt' : kind, mimetype })
			const extra = Object.fromEntries((['caption', 'seconds', 'ptt', 'gifPlayback', 'width', 'height'] as const).flatMap(k => (c[k] === undefined ? [] : [[k, c[k]]])))
			message = { [`${kind}Message`]: { ...up, mimetype, ...extra } }
		} else if (c.text !== undefined) {
			message = await generateWAMessageContent({ text: c.text }, { logger: this.config.logger, backgroundColor: options.backgroundColor, font: options.font, upload: async () => { throw new Error('tidak dipakai') } })
		} else throw new TypeError('[habibih] status grup di mesin zapo hanya mendukung teks, gambar, video, dan audio')
		return wrapGroupStatusMessage(message) as any
	}

	private readonly prepareMedia: InteractiveMediaPreparer = async input => {
		const kind = MEDIA_KINDS.find(k => k in input) as 'image' | 'video' | 'document'
		const media = await this.load((input as any)[kind])
		const mimetype = (input as any).mimetype ?? sniffMime(media) ?? DEFAULT_MIME[kind]
		const up = await this.raw.message.upload(media as any, { type: kind, mimetype })
		return { [`${kind}Message`]: { ...up, mimetype, ...('fileName' in input ? { fileName: input.fileName } : {}) } } as WAMessageContent
	}

	/** Terjemahkan konten Baileys ke konten zapo. */
	private async convert(jid: string, c: any, options: SendOptions): Promise<WaSendMessageContent> {
		if (c.edit) options.editKey = c.edit
		if (c.react) return { type: 'reaction', emoji: c.react.text ?? '', target: c.react.key }
		if (c.delete) return { type: 'revoke', target: c.delete }
		if (c.pin) return { type: c.type === 2 ? 'unpin' : 'pin', target: c.pin, durationSecs: c.time }
		if (c.keep || c.unkeep) return { type: c.keep ? 'keep' : 'unkeep', target: c.keep ?? c.unkeep }
		if (c.forward) {
			options.forward = true
			return c.forward.message
		}
		const association = c.albumParentKey && { messageContextInfo: { messageAssociation: { associationType: ALBUM_CHILD, parentMessageKey: c.albumParentKey } } }
		for (const kind of MEDIA_KINDS) {
			if (!c[kind]) continue
			const media = await this.load(c[kind])
			const mimetype = c.mimetype ?? sniffMime(media) ?? DEFAULT_MIME[kind]
			const { caption, fileName, gifPlayback, ptt, seconds, isAnimated, width, height } = c
			const extra = Object.fromEntries(Object.entries({ caption, fileName, gifPlayback, ptt, seconds, isAnimated, width, height }).filter(([, v]) => v !== undefined))
			return { type: kind === 'video' && c.ptv ? 'ptv' : kind, media, mimetype, ...extra, ...association } as any
		}
		if (c.text !== undefined) return { type: 'text', text: c.text }
		if (c.poll) return { type: 'poll', name: c.poll.name, options: c.poll.values, selectableCount: c.poll.selectableCount ?? 0 }
		if (c.event) {
			const { startDate, endDate, location, isCancelled, call, messageSecret, ...rest } = c.event
			return {
				type: 'event', ...rest, startTime: Math.floor(+startDate / 1000), ...(endDate ? { endTime: Math.floor(+endDate / 1000) } : {}),
				...(isCancelled ? { isCanceled: true } : {}),
				...(location ? { location: { latitude: location.degreesLatitude, longitude: location.degreesLongitude, name: location.name, address: location.address } } : {})
			}
		}
		if (c.stickerPack) {
			const { name, publisher, cover, stickers, packId, description } = c.stickerPack
			const image = await this.load(cover)
			return {
				type: 'sticker-pack', name, publisher, stickerPackId: packId ?? crypto.randomUUID(), ...(description ? { packDescription: description } : {}),
				trayIcon: { media: await toImage(image, 'png', 96), fileName: 'tray.png' },
				coverThumbnail: await toImage(image, 'jpg', 252),
				stickers: await Promise.all(stickers.map(async (s: any, i: number) => ({ media: await toSticker(await this.load(s.data)), fileName: `${i}.webp`, emojis: s.emojis ?? [], mimetype: 'image/webp' })))
			} as any
		}
		const interactive = c.interactive ?? (c.replyButtons && replyButtonsToInteractive(c.replyButtons))
		if (interactive) {
			const copy = interactive.nativeFlow?.buttons?.some((b: any) => b.type === 'cta_copy' || b.name === 'cta_copy')
			const hasMedia = !!(interactive.header?.image || interactive.header?.video || interactive.header?.document)
			// Tombol salin di chat pribadi disembunyikan Android/iPhone tanpa bentuk khusus ini.
			const copyButtonFormat = copy && !isGroup(jid) ? (hasMedia ? 'wrapped' : 'offer') : 'interactive'
			const flow = interactive.nativeFlow && { nativeFlow: { copyButtonFormat, ...interactive.nativeFlow } }
			return (await buildInteractiveContent({ ...interactive, ...flow }, this.prepareMedia, this.config.logger)) as any
		}
		if (c.list) return { listMessage: buildListMessage(c.list) } as any
		return (await generateWAMessageContent(c, {
			logger: this.config.logger,
			upload: async () => {
				throw new Error(`[habibih] konten { ${Object.keys(c).join(', ')} } belum didukung mesin zapo`)
			}
		})) as any
	}

	async send(jid: string, content: AnyMessageContent, options: MiscMessageGenerationOptions = {}): Promise<WAMessage> {
		const c = content as any
		const opts: SendOptions = {}
		const { quoted } = options
		if (quoted) {
			const { remoteJid, participant, id } = quoted.key
			opts.quote = { id: id!, participant: participant ?? (quoted.key.fromMe ? this.me?.id : remoteJid) ?? undefined, remoteJid: remoteJid ?? undefined, message: quoted.message as any }
		}
		if (options.messageId) opts.id = options.messageId
		if (options.ephemeralExpiration) opts.expirationSeconds = Number(options.ephemeralExpiration)
		if (options.scheduledTimestamp) opts.scheduleAt = options.scheduledTimestamp instanceof Date ? Math.floor(options.scheduledTimestamp.getTime() / 1000) : options.scheduledTimestamp
		if (c.viewOnce) opts.viewOnce = true
		if (c.mentions?.length) opts.mentions = c.mentions
		if (c.mentionAll || c.contextInfo) opts.contextInfo = { raw: { ...c.contextInfo, ...(c.mentionAll ? { nonJidMentions: 1 } : {}) } }
		if (options.groupStatus) opts.customNodes = [{ tag: 'meta', attrs: { is_group_status: 'true' } }]
		if (c.react && jid.endsWith('@newsletter')) {
			const serverId = Number(c.react.key.server_id ?? c.react.key.serverId)
			if (!serverId) throw new Error('[habibih] reaksi channel butuh pesan yang diterima dari channel itu')
			const { stanzaId } = await this.raw.newsletter.react({ newsletterJid: jid, parentMessageServerId: serverId, reactionCode: c.react.text ?? '', revoke: !c.react.text })
			return { key: { remoteJid: jid, id: stanzaId, fromMe: true } } as WAMessage
		}
		const converted = options.groupStatus && !c.delete && !c.react ? await this.groupStatus(c, options) : await this.convert(jid, c, opts)
		const result = jid === 'status@broadcast'
			? await this.raw.status.send({ content: converted, recipients: options.statusJidList ?? [], options: opts })
			: await this.raw.message.send(jid, converted, opts)
		const message = this.outgoing.get(result.id)
		this.outgoing.delete(result.id)
		return { key: { remoteJid: jid, id: result.id, fromMe: true }, message, messageTimestamp: Math.floor(Date.now() / 1000) } as WAMessage
	}
	async download(msg: WAMessage, maxBytes: number) {
		const source = msg.message as any
		const channel = msg.key.remoteJid?.endsWith('@newsletter')
		return collect(await (channel ? this.raw.newsletter.downloadMedia(source) : this.raw.message.download(source)), maxBytes)
	}
	async read(keys: WAMessageKey[]) {
		for (const k of keys) await this.raw.message.sendReceipt(k.remoteJid!, k.id!, { type: 'read', ...(k.participant ? { participant: k.participant } : {}) } as any)
	}
	async presence(state: Parameters<Engine['presence']>[0], jid?: string) {
		if (state === 'available' || state === 'unavailable') return this.raw.presence.send(state)
		await this.raw.presence.sendChatstate(jid!, state === 'recording' ? { state: 'composing', media: 'audio' } : { state })
	}
	async rejectCall(call: CallInfo) {
		await this.raw.lowlevel.sendNode({
			tag: 'call',
			attrs: { from: this.raw.getCredentials()!.meJid!, to: call.from },
			content: [{ tag: 'reject', attrs: { 'call-id': call.id, 'call-creator': call.from, count: '0' } }]
		})
	}
	async exists(phone: string) {
		const [hit] = await this.raw.profile.getLidsByPhoneNumbers([phone])
		return hit?.exists ? `${phone}@s.whatsapp.net` : null
	}
	async avatar(jid: string) {
		return (await this.raw.profile.getProfilePicture(jid, 'image').catch(() => undefined))?.url
	}
	async setAvatar(jid: string, image: Buffer) {
		await this.raw.profile.setProfilePicture(image, isGroup(jid) ? jid : undefined)
	}
	async setProfile({ name, about }: { name?: string; about?: string }) {
		if (name !== undefined) await this.raw.profile.setPushName(name)
		if (about !== undefined) await this.raw.profile.setStatus(about)
	}
	async block(jid: string, blocked: boolean) {
		await (blocked ? this.raw.privacy.blockUser(jid) : this.raw.privacy.unblockUser(jid))
	}
	async groupInfo(jid: string) {
		return toGroupInfo(await this.raw.group.queryGroupMetadata(jid))
	}
	async groups() {
		return (await this.raw.group.queryAllGroups()).map(toGroupInfo)
	}
	async groupCreate(name: string, members: string[]) {
		return toGroupInfo(await this.raw.group.createGroup(name, members))
	}
	async groupMembers(jid: string, members: string[], action: ParticipantAction) {
		const g = this.raw.group
		const run = { add: g.addParticipants, remove: g.removeParticipants, promote: g.promoteParticipants, demote: g.demoteParticipants }[action]
		return (await run(jid, members)).map(r => ({ jid: r.jid, ok: r.status === 'ok', status: r.code }))
	}
	async groupUpdate(jid: string, { name, desc, announce, locked, ephemeral, approval }: Parameters<Engine['groupUpdate']>[1]) {
		const g = this.raw.group
		if (name !== undefined) await g.setSubject(jid, name)
		if (desc !== undefined) await g.setDescription(jid, desc || null, (await g.queryGroupMetadata(jid)).descId)
		if (announce !== undefined) await g.setSetting(jid, 'announcement', announce)
		if (locked !== undefined) await g.setSetting(jid, 'restrict', locked)
		if (ephemeral !== undefined) await g.setEphemeralDuration(jid, ephemeral)
		if (approval !== undefined) await g.setSetting(jid, 'membership_approval_mode', approval)
	}
	async groupInviteCode(jid: string, revoke = false) {
		return revoke ? (await this.raw.group.revokeInvite(jid)).code : this.raw.group.queryInviteCode(jid)
	}
	async groupJoin(code: string) {
		return (await this.raw.group.joinGroupViaLink(code)).groupJid
	}
	async groupLeave(jid: string) {
		await this.raw.group.leaveGroup([jid])
	}
	async groupRequests(jid: string) {
		return (await this.raw.group.queryMembershipApprovalRequests(jid)).map(r => ({
			jid: r.jid, phone: phoneOf(r.jid, r.requestor === r.jid ? r.requestorPhone : undefined), at: r.requestTime ? new Date(r.requestTime * 1000) : undefined, method: r.requestMethod
		}))
	}
	async groupRequestsUpdate(jid: string, members: string[], action: 'approve' | 'reject') {
		// Fungsi bawaan zapo tidak mengembalikan hasil per orang, jadi permintaannya dikirim langsung.
		const result = await this.raw.lowlevel.query({
			tag: 'iq', attrs: { to: jid, type: 'set', xmlns: 'w:g2' },
			content: [{ tag: 'membership_requests_action', attrs: {}, content: [{ tag: action, attrs: {}, content: members.map(m => ({ tag: 'participant', attrs: { jid: m } })) }] }]
		})
		if (result.attrs.type === 'error') throw new Error(`[habibih] WhatsApp menolak permintaan (${childOf(result, 'error')?.attrs.code ?? '?'})`)
		const done = childOf(childOf(result, 'membership_requests_action'), action)?.content
		return (Array.isArray(done) ? done : []).map((p: BinaryNode, i) => ({ jid: p.attrs.jid ?? members[i]!, ok: !p.attrs.error, status: Number(p.attrs.error ?? 200) }))
	}
	async channelInfo(by: 'jid' | 'invite', key: string) {
		const info = await (by === 'jid' ? this.raw.newsletter.fetch(key) : this.raw.newsletter.fetchByInvite(key))
		if (!info.jid) throw new Error(`[habibih] channel "${key}" tidak ditemukan`)
		return toChannelInfo(info)
	}
	async channelCreate(name: string, description?: string) {
		return toChannelInfo(await this.raw.newsletter.create({ name, description }))
	}
	async channelUpdate(jid: string, change: Parameters<Engine['channelUpdate']>[1]) {
		await this.raw.newsletter.update(jid, change)
	}
	async channelAction(jid: string, action: ChannelAction) {
		const n = this.raw.newsletter
		if (action === 'follow' || action === 'unfollow') await n[action](jid)
		else await n.mute({ newsletterJid: jid, mute: action === 'mute' })
	}
}
