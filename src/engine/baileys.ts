import {
	DisconnectReason, defaultReconnectPolicy, makeCacheableSignalKeyStore, WAMessageStatus,
	type AnyMessageContent, type GroupMetadata, type MiscMessageGenerationOptions, type MessageUserReceiptUpdate, type NewsletterMetadata, type ReachoutTimelockState, type ReconnectContext, type WAMessage, type WAMessageKey
} from 'baileys'
import type { Agent as HttpsAgent } from 'node:https'
import { makeWASocket, type HabibihSocket } from '../socket.js'
import { bareJid, collect, fetchThumbnail, isLid, isPn, phoneOf } from '../util.js'
import { openAuth, type AuthStore } from './auth.js'
import { fromUnix, toNewChatQuota, toRestriction } from './limits.js'
import { Engine, type AccountLimits, type CallInfo, type ChannelAction, type ChannelInfo, type EngineConfig, type GroupInfo, type Me, type ParticipantAction, type Receipt, type Restriction } from './types.js'

const toGroupInfo = (g: GroupMetadata): GroupInfo => ({
	id: g.id, name: g.subject, desc: g.desc, owner: g.ownerPn ?? g.owner, announce: !!g.announce, locked: !!g.restrict, raw: g,
	participants: g.participants.map(p => ({
		id: p.id,
		lid: isLid(p.id) ? p.id : p.lid,
		pn: isPn(p.id) ? p.id : p.phoneNumber,
		admin: !!p.admin || !!p.isAdmin,
		superadmin: p.admin === 'superadmin' || !!p.isSuperAdmin
	}))
})

const textOf = (v: any): string | undefined => (typeof v === 'string' ? v : v?.text) || undefined
const toChannelInfo = (c: NewsletterMetadata): ChannelInfo => {
	const t = c.thread_metadata
	const invite = t?.invite ?? c.invite
	const followers = t?.subscribers_count ?? c.subscribers
	return {
		id: c.id, name: textOf(t?.name) ?? c.name ?? '', description: textOf(t?.description) ?? c.description,
		followers: followers === undefined ? undefined : Number(followers),
		link: invite && `https://whatsapp.com/channel/${invite}`,
		role: c.viewer_metadata?.role, verified: (t?.verification ?? c.verification) === 'VERIFIED', raw: c
	}
}

const restrictionOf = ({ isActive, timeEnforcementEnds, enforcementType }: ReachoutTimelockState): Restriction =>
	toRestriction({ active: !!isActive, until: timeEnforcementEnds, type: enforcementType })

/** Satu catatan bisa memuat beberapa status, karena Baileys menggabungkan laporan yang datang berdekatan. */
const toReceipts = ({ key, receipt }: MessageUserReceiptUpdate): Receipt[] => {
	const times = { delivered: receipt.receiptTimestamp, read: receipt.readTimestamp, played: receipt.playedTimestamp }
	const by = receipt.userJid ?? bareJid(key.remoteJid)
	return Object.entries(times).flatMap(([status, time]) => {
		const at = fromUnix(Number(time))
		return at ? [{ key: { ...key, remoteJid: bareJid(key.remoteJid) }, by, status: status as Receipt['status'], at }] : []
	})
}

/** Baileys mengubah objek pesannya sendiri saat ada edit/hapus, jadi simpan salinan. */
const snapshot = (msg: WAMessage): WAMessage => ({ ...msg, key: { ...msg.key } })

export class BaileysEngine extends Engine {
	readonly name = 'baileys'
	raw!: HabibihSocket
	private auth?: AuthStore
	private rounds = 0
	private stopping = false
	/** QR sempat muncul di koneksi ini, artinya yang gagal adalah login, bukan jaringan. */
	private loginOffered = false

	constructor(private readonly config: EngineConfig) {
		super()
	}

	get me(): Me | undefined {
		const user = this.raw?.user
		return user?.id ? { id: bareJid(user.id), lid: user.lid ? bareJid(user.lid) : undefined, name: user.name } : undefined
	}

	private isMe(jid: string | null | undefined): boolean {
		return bareJid(jid) === this.me?.id || bareJid(jid) === this.me?.lid
	}

	get connected(): boolean {
		return this.raw?.getStatus() === 'open' && !!this.me
	}

	/** Sudah benar-benar tertaut? `creds.me` juga terisi saat pairing code baru diminta, jadi tidak cukup. */
	private get paired() {
		return !!this.auth?.state.creds.account
	}

	private forgetPendingPairing() {
		const creds = this.auth!.state.creds
		if (creds.me && !this.paired) {
			creds.me = undefined
			creds.pairingCode = undefined
		}
	}

	private readonly reconnect = (ctx: ReconnectContext): number | false => {
		if (this.stopping) return false
		if (this.paired) return defaultReconnectPolicy({ ...ctx, isLoggedIn: true })
		this.forgetPendingPairing()
		if (ctx.statusCode === DisconnectReason.forbidden) return false
		// Jaringan bermasalah sebelum QR muncul: coba terus, makin jarang.
		if (!this.loginOffered) return Math.min(30_000, 1000 * 2 ** Math.min(ctx.attempt - 1, 5))
		// QR / kode kedaluwarsa: mulai putaran baru sampai batasnya.
		this.loginOffered = false
		return ++this.rounds < this.config.maxLoginRounds ? 1500 : false
	}

	async start() {
		this.stopping = false
		this.rounds = 0
		this.auth = await openAuth(this.config.dir)
		this.forgetPendingPairing()
		const { state } = this.auth
		const { logger, getMessage, getGroup, agent, options } = this.config
		const sock = makeWASocket({
			logger,
			syncFullHistory: false,
			// Bot tidak butuh riwayat chat lama; tanpa ini koneksi jauh lebih cepat siap.
			shouldSyncHistoryMessage: () => false,
			markOnlineOnConnect: false,
			getMessage: async key => getMessage(key)?.message ?? undefined,
			cachedGroupMetadata: async jid => getGroup(jid)?.raw as GroupMetadata | undefined,
			...(agent ? { agent: agent as HttpsAgent, fetchAgent: agent as HttpsAgent, options: { agent: agent as HttpsAgent } } : {}),
			...options,
			auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
			autoConnect: false,
			reconnect: this.reconnect,
			// Auto-follow channel diurus Client, bukan wrapper soket.
			channels: false
		})
		this.raw = sock
		this.bind(sock)
		// Kegagalan dilaporkan lewat event `close`.
		sock.connect().catch(() => {})
	}

	private bind(sock: HabibihSocket) {
		const { ev } = sock
		const guard = <A extends unknown[]>(fn: (...args: A) => unknown) => async (...args: A) => {
			try {
				await fn(...args)
			} catch (e) {
				this.emit('error', e)
			}
		}
		let codeAsked = false
		ev.on('creds.update', guard(() => this.auth?.save()))
		ev.on('connection.update', guard(async ({ connection, qr, lastDisconnect, reachoutTimeLock }) => {
			if (reachoutTimeLock) this.emit('restriction', restrictionOf(reachoutTimeLock))
			if (qr) {
				this.loginOffered = true
				if (!this.config.usePairingCode) this.emit('qr', qr)
				else if (!codeAsked) {
					codeAsked = true
					this.emit('pairable')
				}
			}
			if (connection === 'connecting') this.emit('connecting')
			if (connection === 'open' && this.me) {
				this.rounds = 0
				this.emit('open', this.me)
			}
			if (connection === 'close') {
				codeAsked = false
				const code = (lastDisconnect?.error as any)?.output?.statusCode as number | undefined
				// Status `reconnecting` baru terisi setelah event ini selesai.
				await new Promise(r => setImmediate(r))
				const reason = this.stopping ? 'stopped' : (code !== undefined && DisconnectReason[code]) || lastDisconnect?.error?.message || 'unknown'
				const loggedOut = code === DisconnectReason.loggedOut && !this.stopping
				this.emit('close', { reason, code, willReconnect: sock.getStatus() === 'reconnecting' || sock.getStatus() === 'connecting' })
				if (loggedOut) {
					await this.releaseAndForget()
					this.emit('logout')
				}
			}
		}))
		ev.on('messages.upsert', guard(({ messages, type }) => {
			for (const original of messages) {
				const msg = snapshot(original)
				if (type === 'append' && msg.key.fromMe) this.recordSent(msg)
				else if (type === 'notify' && msg.message) this.emit('message', msg)
			}
		}))
		ev.on('messages.update', guard(updates => {
			for (const { key, update } of updates) {
				if (update.messageStubType === 1 && update.message === null) this.emit('delete', key, update.key ?? key)
				else if (update.message?.editedMessage?.message) this.emit('edit', key, update.message.editedMessage.message)
				this.reportRejection(key, update)
				for (const vote of update.pollUpdates ?? []) {
					this.emit('vote', key, vote.pollUpdateMessageKey as WAMessageKey, (vote.vote?.selectedOptions ?? []) as Uint8Array[])
				}
			}
		}))
		ev.on('message-receipt.update', guard(updates => {
			for (const update of updates) this.reportReceipt(update)
		}))
		ev.on('messages.reaction', guard(list => {
			for (const { key, reaction } of list) this.emit('reaction', key, reaction.text ?? '', reaction.key as WAMessageKey)
		}))
		ev.on('group-participants.update', guard(({ id, participants, action, author }) => {
			if (action !== 'modify') this.emit('participants', id, action, participants.map(p => p.id), author)
		}))
		ev.on('group.join-request', guard(r => {
			const jid = r.participant || r.participantPn
			if (r.action === 'created' && jid) this.emit('joinRequest', r.id, { jid, phone: phoneOf(r.participantPn, jid), at: new Date(), method: r.method })
		}))
		ev.on('groups.update', guard(list => {
			for (const g of list) if (g.id) this.emit('group', g.id)
		}))
		ev.on('call', guard(calls => {
			for (const c of calls) {
				if (c.status !== 'offer' || c.offline) continue
				this.emit('call', { id: c.id, from: c.from, phone: phoneOf(c.callerPn, c.from), isVideo: !!c.isVideo, isGroup: !!c.isGroup })
			}
		}))
	}

	/** Laporan yang datang tepat setelah pengiriman tidak punya event sendiri; Baileys menempelkannya di pesan ini. */
	private recordSent(msg: WAMessage) {
		this.emit('sent', msg)
		this.reportRejection(msg.key, msg)
		for (const receipt of msg.userReceipt ?? []) this.reportReceipt({ key: msg.key, receipt })
	}
	private reportRejection(key: WAMessageKey, { status, messageStubParameters }: Partial<WAMessage>) {
		if (status !== WAMessageStatus.ERROR || !key.fromMe) return
		this.emit('receipt', { key, by: bareJid(key.remoteJid), status: 'failed', code: messageStubParameters?.[0] ?? undefined })
	}
	private reportReceipt(update: MessageUserReceiptUpdate) {
		// Perangkat lain milik nomor ini juga melapor; itu bukan lawan chat.
		if (!update.key.fromMe || this.isMe(update.receipt.userJid)) return
		for (const receipt of toReceipts(update)) this.emit('receipt', receipt)
	}

	private async disconnect(): Promise<AuthStore | undefined> {
		const { raw, auth } = this
		this.auth = undefined
		await raw?.destroy()
		return auth
	}
	private async release() {
		const auth = await this.disconnect()
		await auth?.save().catch(() => {})
		auth?.close()
	}
	private async releaseAndForget() {
		const auth = await this.disconnect()
		await auth?.clear()
	}
	async stop() {
		this.stopping = true
		await this.release()
	}
	async logout() {
		this.stopping = true
		await this.raw.logout().catch(() => {})
		await this.releaseAndForget()
		this.emit('logout')
	}
	requestPairingCode(phone: string, custom?: string) {
		return this.raw.requestPairingCode(phone, custom)
	}
	async send(jid: string, content: AnyMessageContent, options?: MiscMessageGenerationOptions) {
		const sent = await this.raw.sendMessage(jid, content, options)
		if (!sent) return undefined
		const msg = snapshot(sent)
		this.emit('sent', msg)
		return msg
	}
	async download(msg: WAMessage, maxBytes: number) {
		// Lewat socket supaya memakai server media dari WhatsApp dan otomatis minta kirim ulang bila medianya kedaluwarsa.
		return collect(await this.raw.downloadMediaMessage(msg, 'stream', {}), maxBytes)
	}
	async read(keys: WAMessageKey[]) {
		await this.raw.readMessages(keys)
	}
	async presence(state: Parameters<Engine['presence']>[0], jid?: string) {
		await this.raw.sendPresenceUpdate(state, jid)
	}
	async rejectCall(call: CallInfo) {
		await this.raw.rejectCall(call.id, call.from)
	}
	async limits(): Promise<AccountLimits> {
		const [timelock, quota] = await Promise.all([
			this.raw.fetchAccountReachoutTimelock(),
			this.raw.fetchNewChatMessageCap().catch(error => void this.config.logger.warn({ error }, 'kuota chat baru tidak tersedia'))
		])
		return {
			...restrictionOf(timelock),
			newChats: toNewChatQuota({ total: quota?.total_quota, used: quota?.used_quota, status: quota?.capping_status, resetAt: fromUnix(quota?.cycle_end_timestamp) })
		}
	}
	async exists(phone: string) {
		const [hit] = (await this.raw.onWhatsApp(phone)) ?? []
		return hit?.exists ? hit.jid : null
	}
	avatar(jid: string) {
		return this.raw.profilePictureUrl(jid, 'image').catch(() => undefined)
	}
	async setAvatar(jid: string, image: Buffer) {
		await this.raw.updateProfilePicture(jid, image)
	}
	async setProfile({ name, about }: { name?: string; about?: string }) {
		if (name !== undefined) await this.raw.updateProfileName(name)
		if (about !== undefined) await this.raw.updateProfileStatus(about)
	}
	async block(jid: string) {
		await this.raw.updateBlockStatus(jid, 'block')
	}
	async unblock(jid: string) {
		await this.raw.updateBlockStatus(jid, 'unblock')
	}
	async groupInfo(jid: string) {
		return toGroupInfo(await this.raw.groupMetadata(jid))
	}
	async groups() {
		return Object.values(await this.raw.groupFetchAllParticipating()).map(toGroupInfo)
	}
	async groupCreate(name: string, members: string[]) {
		return toGroupInfo(await this.raw.groupCreate(name, members))
	}
	async groupMembers(jid: string, members: string[], action: ParticipantAction) {
		const result = await this.raw.groupParticipantsUpdate(jid, members, action)
		return result.map((r, i) => ({ jid: r.jid ?? members[i]!, ok: String(r.status) === '200', status: Number(r.status) }))
	}
	async groupUpdate(jid: string, { name, desc, announce, locked, ephemeral, approval }: Parameters<Engine['groupUpdate']>[1]) {
		if (name !== undefined) await this.raw.groupUpdateSubject(jid, name)
		if (desc !== undefined) await this.raw.groupUpdateDescription(jid, desc)
		if (announce !== undefined) await this.raw.groupSettingUpdate(jid, announce ? 'announcement' : 'not_announcement')
		if (locked !== undefined) await this.raw.groupSettingUpdate(jid, locked ? 'locked' : 'unlocked')
		if (ephemeral !== undefined) await this.raw.groupToggleEphemeral(jid, ephemeral)
		if (approval !== undefined) await this.raw.groupJoinApprovalMode(jid, approval ? 'on' : 'off')
	}
	async groupInviteCode(jid: string) {
		return (await this.raw.groupInviteCode(jid)) ?? ''
	}
	async groupRevokeInvite(jid: string) {
		return (await this.raw.groupRevokeInvite(jid)) ?? ''
	}
	async groupInvite(code: string) {
		const { id, subject } = await this.raw.groupGetInviteInfo(code) as GroupMetadata
		const photoUrl = await this.raw.profilePictureUrl(id, 'preview').catch(() => undefined)
		return { id, name: subject, photo: await fetchThumbnail(photoUrl, this.config.agent) }
	}
	async groupJoin(code: string) {
		return (await this.raw.groupAcceptInvite(code)) ?? ''
	}
	async groupLeave(jid: string) {
		await this.raw.groupLeave(jid)
	}
	async groupRequests(jid: string) {
		return (await this.raw.groupRequestParticipantsList(jid)).map((r: Record<string, string>) => ({
			jid: r.jid!,
			// `requestor` bisa orang yang mengajak, jadi nomornya hanya dipakai bila memang orang yang sama.
			phone: phoneOf(r.phone_number, r.jid, r.requestor === r.jid ? r.requestor_pn : undefined), at: r.request_time ? new Date(Number(r.request_time) * 1000) : undefined, method: r.request_method
		}))
	}
	async groupRequestsUpdate(jid: string, members: string[], action: 'approve' | 'reject') {
		const result = await this.raw.groupRequestParticipantsUpdate(jid, members, action)
		return result.map((r, i) => ({ jid: r.jid ?? members[i]!, ok: String(r.status) === '200', status: Number(r.status) }))
	}
	async channelInfo(by: 'jid' | 'invite', key: string) {
		const info = await this.raw.newsletterMetadata(by, key)
		if (!info) throw new Error(`[habibih] channel "${key}" tidak ditemukan`)
		return toChannelInfo(info)
	}
	async channelCreate(name: string, description?: string) {
		return toChannelInfo(await this.raw.newsletterCreate(name, description))
	}
	async channelUpdate(jid: string, { name, description, picture }: Parameters<Engine['channelUpdate']>[1]) {
		if (name !== undefined) await this.raw.newsletterUpdateName(jid, name)
		if (description !== undefined) await this.raw.newsletterUpdateDescription(jid, description)
		if (picture) await this.raw.newsletterUpdatePicture(jid, picture)
	}
	async channelAction(jid: string, action: ChannelAction) {
		const { raw } = this
		await { follow: raw.newsletterFollow, unfollow: raw.newsletterUnfollow, mute: raw.newsletterMute, unmute: raw.newsletterUnmute }[action](jid)
	}
}
