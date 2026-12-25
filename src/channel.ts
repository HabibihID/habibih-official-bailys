import type { Client } from './client.js'
import type { FriendlyContent, MediaInput } from './content.js'
import type { ChannelAction } from './engine/types.js'
import type { SendOptions } from './message.js'
import { loadMedia } from './util.js'

const inviteCodeOf = (link: string) => link.replace(/^https?:\/\/(www\.)?whatsapp\.com\/channel\//, '').split(/[/?#]/)[0]!

/** Semua aksi untuk satu channel. */
export const channelActions = (client: Client, idOrLink: string) => {
	const { engine } = client
	const target = idOrLink.trim()
	const isJid = target.endsWith('@newsletter')
	const info = () => (isJid ? engine.channelInfo('jid', target) : engine.channelInfo('invite', inviteCodeOf(target)))

	let resolvedJid: Promise<string> | undefined
	const jid = (): Promise<string> => {
		if (isJid) return Promise.resolve(target)
		resolvedJid ??= info().then(c => c.id)
		// Gagal sekali jangan diingat, supaya panggilan berikutnya mencoba lagi.
		resolvedJid.catch(() => { resolvedJid = undefined })
		return resolvedJid
	}
	const act = (action: ChannelAction) => async () => engine.channelAction(await jid(), action)
	return {
		info,
		/** Kirim ke channel. Bot harus owner atau admin channel. */
		send: async (content: FriendlyContent, options?: SendOptions) => client.send(await jid(), content, options),
		follow: act('follow'), unfollow: act('unfollow'), mute: act('mute'), unmute: act('unmute'),
		setName: async (name: string) => engine.channelUpdate(await jid(), { name }),
		setDescription: async (description: string) => engine.channelUpdate(await jid(), { description }),
		setAvatar: async (image: MediaInput) => engine.channelUpdate(await jid(), { picture: await loadMedia(image, client.maxMediaBytes) })
	}
}
