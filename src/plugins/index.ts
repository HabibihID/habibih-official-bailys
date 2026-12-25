import type { Client } from '../client.js'
import type { FriendlyContent } from '../content.js'
import type { GroupInfo } from '../engine/types.js'
import type { Message } from '../message.js'
import { tag } from '../util.js'

export { consoleLog, type ConsoleLogOptions } from './console.js'

type Enabled = (chat: string) => boolean | Promise<boolean>
const always: Enabled = () => true
const LINK = /\b(?:https?:\/\/|www\.)\S+|\b(?:chat\.whatsapp\.com|wa\.me|t\.me)\/\S+/gi

/** Hapus link dari non-admin. Bot harus admin. */
export const antiLink = ({ enabled = always, kick = false, allow = [], onlyGroupLinks = false, warning = (m: Message): FriendlyContent => ({ text: `${tag(m.sender)} dilarang kirim link di sini.`, mentions: [m.sender] }) }: {
	enabled?: Enabled
	/** Keluarkan pengirimnya juga. */
	kick?: boolean
	/** Domain yang boleh, mis. `['youtube.com']`. */
	allow?: string[]
	/** Hanya blokir link undangan grup WhatsApp. */
	onlyGroupLinks?: boolean
	warning?: (m: Message) => FriendlyContent
} = {}) => (client: Client) => {
	client.use(async (m, next) => {
		const links = m.isGroup && !m.fromMe ? m.text.match(LINK) ?? [] : []
		const bad = links.some(l => (onlyGroupLinks ? /chat\.whatsapp\.com/i.test(l) : !allow.some(d => {
			const host = l.replace(/^https?:\/\//i, '').split(/[/?#:]/)[0]!.toLowerCase()
			return host === d || host.endsWith(`.${d}`)
		})))
		if (!bad || !(await enabled(m.chat)) || client.isOwner(m) || (await client.isAdmin(m.chat, m.sender)) || !(await client.isBotAdmin(m.chat))) return next()
		await m.delete()
		await m.send(warning(m))
		if (kick) await client.group(m.chat).kick(m.sender)
	})
}

/** Sambut anggota baru dan pamitan. Kembalikan `null` untuk tidak mengirim apa-apa. */
export const welcome = ({ enabled = always, join = (who: string, g: GroupInfo): FriendlyContent | null => ({ text: `Halo ${tag(who)}, selamat datang di *${g.name}*!`, mentions: [who] }), leave = (who: string, _g: GroupInfo): FriendlyContent | null => ({ text: `Sampai jumpa ${tag(who)}.`, mentions: [who] }) }: {
	enabled?: Enabled
	join?: (who: string, group: GroupInfo) => FriendlyContent | null
	leave?: (who: string, group: GroupInfo) => FriendlyContent | null
} = {}) => (client: Client) => {
	client.on('members', async ({ group, action, members }) => {
		if ((action !== 'add' && action !== 'remove') || !(await enabled(group))) return
		if (members.some(who => who === client.me?.id || who === client.me?.lid)) return
		const info = await client.groupInfo(group)
		for (const who of members) {
			const content = (action === 'add' ? join : leave)(who, info)
			if (content) await client.send(group, content)
		}
	})
}

/** Tolak telepon masuk otomatis. */
export const antiCall = ({ message = 'Maaf, bot tidak bisa menerima telepon.', block = false }: { message?: FriendlyContent | null; block?: boolean } = {}) => (client: Client) => {
	client.on('call', async call => {
		if (call.isGroup) return
		await call.reject()
		if (message) await client.send(call.from, message)
		if (block) await client.block(call.from)
	})
}

/** Tampilkan lagi pesan teks/media yang dihapus anggota. Beri tahu anggota grup kalau fitur ini aktif. */
export const antiDelete = ({ enabled = always }: { enabled?: Enabled } = {}) => (client: Client) => {
	client.on('delete', async ({ chat, message }) => {
		if (!message || message.fromMe || message.isViewOnce || !(await enabled(chat))) return
		await client.send(chat, { text: `${tag(message.sender)} menghapus pesan ini:`, mentions: [message.sender] })
		await message.forward(chat)
	})
}
