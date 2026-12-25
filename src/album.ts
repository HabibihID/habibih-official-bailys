import type { AnyMessageContent, MiscMessageGenerationOptions, WAMessage } from 'baileys'
import { normalizeContent, type MediaInput } from './content.js'

export type AlbumItem = ({ image: MediaInput } | { video: MediaInput }) & { caption?: string }
type Send = (jid: string, content: AnyMessageContent, options?: MiscMessageGenerationOptions) => Promise<WAMessage | undefined>

/** Kirim beberapa foto/video sebagai satu album. Hasil: pesan induk lalu tiap media. */
export const sendAlbum = async (send: Send, jid: string, items: AlbumItem[], caption?: string, options?: MiscMessageGenerationOptions): Promise<(WAMessage | undefined)[]> => {
	if (items.length < 2) throw new TypeError('[habibih] album butuh minimal 2 foto/video')
	const videos = items.filter(i => 'video' in i).length
	const parent = await send(jid, { album: { expectedImageCount: items.length - videos, expectedVideoCount: videos } }, options)
	const sent = [parent]
	for (const [i, item] of items.entries()) {
		const content = normalizeContent({ ...item, caption: item.caption ?? (i === 0 ? caption : undefined) } as any) as any
		sent.push(await send(jid, { ...content, albumParentKey: parent!.key }))
	}
	return sent
}
