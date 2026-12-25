import type { AnyMessageContent } from 'baileys'
import type { Client } from './client.js'
import { normalizeContent, type FriendlyContent, type MediaInput } from './content.js'
import type { Engine, GroupInfo, JoinRequest, ParticipantAction, ParticipantResult } from './engine/types.js'
import type { SendOptions } from './message.js'
import { bareJid, LimitedMap, toJid } from './util.js'

type Requester = string | JoinRequest
const FRESH_MS = 5 * 60_000

/** Info grup yang disimpan sebentar supaya tidak bertanya ke WhatsApp di tiap pesan. */
export class GroupDirectory {
	private readonly cache = new LimitedMap<string, { info: GroupInfo; at: number }>(500)
	private readonly pending = new Map<string, Promise<GroupInfo>>()

	constructor(private readonly getEngine: () => Engine) {}

	cached(jid: string): GroupInfo | undefined {
		const hit = this.cache.get(jid)
		return hit && Date.now() - hit.at < FRESH_MS ? hit.info : undefined
	}
	/** Permintaan bersamaan untuk grup yang sama digabung jadi satu. */
	async fetch(jid: string): Promise<GroupInfo> {
		let request = this.pending.get(jid)
		if (!request) {
			request = this.getEngine().groupInfo(jid).finally(() => this.pending.delete(jid))
			this.pending.set(jid, request)
		}
		const info = await request
		this.cache.set(jid, { info, at: Date.now() })
		return info
	}
	async info(jid: string): Promise<GroupInfo> {
		return this.cached(jid) ?? this.fetch(jid)
	}
	forget(jid: string): void {
		this.cache.delete(jid)
	}
	async isAdmin(group: string, jid: string): Promise<boolean> {
		const who = bareJid(jid)
		const { participants } = await this.info(group)
		return participants.some(p => p.admin && [p.id, p.lid, p.pn].some(id => id && bareJid(id) === who))
	}
}

/** Semua aksi untuk satu grup. */
export const groupActions = (client: Client, directory: GroupDirectory, jid: string) => {
	const { engine } = client
	const changeMembers = (action: ParticipantAction) => async (who: string | string[]): Promise<ParticipantResult[]> => {
		const result = await engine.groupMembers(jid, [who].flat().map(toJid), action)
		directory.forget(jid)
		return result
	}
	const decide = (action: 'approve' | 'reject') => async (who: Requester | readonly Requester[]): Promise<ParticipantResult[]> => {
		const jids = ([who].flat() as Requester[]).map(r => toJid(typeof r === 'string' ? r : r.jid))
		return jids.length ? engine.groupRequestsUpdate(jid, jids, action) : []
	}
	const update = async (change: Parameters<Engine['groupUpdate']>[1]) => {
		await engine.groupUpdate(jid, change)
		directory.forget(jid)
	}
	const inviteLink = (code: string) => `https://chat.whatsapp.com/${code}`
	return {
		info: (fresh?: boolean) => client.groupInfo(jid, fresh),
		add: changeMembers('add'), kick: changeMembers('remove'), promote: changeMembers('promote'), demote: changeMembers('demote'),
		/** Semua anggota boleh kirim pesan. */
		open: () => update({ announce: false }),
		/** Hanya admin yang boleh kirim pesan. */
		close: () => update({ announce: true }),
		/** Hanya admin yang boleh ubah info grup. */
		lock: () => update({ locked: true }),
		unlock: () => update({ locked: false }),
		setName: (name: string) => update({ name }),
		setDescription: (desc: string) => update({ desc }),
		setAvatar: (image: MediaInput) => client.setAvatar(image, jid),
		/** Pesan sementara, dalam detik. 0 = mati. */
		setDisappearing: (seconds: number) => update({ ephemeral: seconds }),
		link: async () => inviteLink(await engine.groupInviteCode(jid)),
		revokeLink: async () => inviteLink(await engine.groupRevokeInvite(jid)),
		/** Anggota baru harus disetujui admin (`true`) atau bebas masuk (`false`). */
		setApproval: (on: boolean) => update({ approval: on }),
		/** Daftar orang yang menunggu persetujuan. */
		requests: () => engine.groupRequests(jid),
		/** Terima permintaan: satu JID, beberapa JID, atau hasil `requests()`. */
		approve: decide('approve'),
		reject: decide('reject'),
		leave: () => engine.groupLeave(jid),
		/** Mention semua anggota tanpa menampilkan daftar nama. */
		hideTag: async (content: FriendlyContent, options?: SendOptions) => {
			const mentions = (await directory.info(jid)).participants.map(p => p.id)
			return client.send(jid, { ...(normalizeContent(content) as object), mentions } as AnyMessageContent, options)
		}
	}
}
