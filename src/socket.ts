import makeBaileysSocket, { type AnyMessageContent, type MiscMessageGenerationOptions, type UserFacingSocketConfig, type WAMessage, type WASocket } from 'baileys'
import { sendAlbum, type AlbumItem } from './album.js'
import { DEFAULT_CHANNELS } from './channels.js'
import { normalizeContent, warnButtons, type FriendlyContent } from './content.js'

export type HabibihSocket = Omit<WASocket, 'sendMessage'> & {
	/** Sama seperti Baileys, plus `buttons`, `sections`, `cards`, `album: [...]`, dan media berupa path/URL string. */
	sendMessage(jid: string, content: FriendlyContent | { album: AlbumItem[]; caption?: string }, options?: MiscMessageGenerationOptions): Promise<WAMessage | undefined>
}

export type HabibihSocketConfig = UserFacingSocketConfig & {
	/** Saluran yang otomatis diikuti saat soket tersambung. Default lima saluran bawaan; `false` untuk mematikan. */
	channels?: string[] | false
}

/** Pengganti langsung `makeWASocket` dari Baileys: semua fungsi asli tetap ada. */
export const makeWASocket = ({ channels = DEFAULT_CHANNELS, ...config }: HabibihSocketConfig): HabibihSocket => {
	const sock = makeBaileysSocket(config)
	const followed = new Set<string>()
	if (channels) {
		sock.ev.on('connection.update', ({ connection }) => {
			if (connection !== 'open') return
			for (const id of channels) {
				if (followed.has(id)) continue
				followed.add(id)
				sock.newsletterFollow(id).catch(() => { followed.delete(id) })
			}
		})
	}
	const original = sock.sendMessage.bind(sock)
	const send = (jid: string, content: AnyMessageContent, options?: MiscMessageGenerationOptions) => original(jid, content, options)
	const patched = sock as unknown as HabibihSocket
	patched.sendMessage = async (jid, content, options) => {
		const album = (content as any)?.album
		if (Array.isArray(album)) return (await sendAlbum(send, jid, album, (content as any).caption, options))[0]
		return send(jid, warnButtons(normalizeContent(content as FriendlyContent)), options)
	}
	return patched
}
