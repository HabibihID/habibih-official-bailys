import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MediaInput } from './content.js'
import { ffmpeg, loadMedia, sniffMime } from './util.js'

export type StickerOptions = {
	pack?: string
	author?: string
	emojis?: string[]
	/** `true` = potong jadi kotak penuh. Default: gambar utuh dengan tepi transparan. */
	crop?: boolean
}
const SIZE = 512
const MAX_ANIMATED = 1_000_000

const loadSharp = async (): Promise<any> => {
	try {
		return (await import('sharp')).default
	} catch {
		return undefined
	}
}

/** Jalankan ffmpeg lewat folder sementara yang selalu dibersihkan. */
const convert = async (input: Buffer, output: string, args: string[]): Promise<Buffer> => {
	const dir = await mkdtemp(join(tmpdir(), 'habibih-'))
	try {
		const src = join(dir, 'in')
		const out = join(dir, output)
		await writeFile(src, input)
		await ffmpeg(['-i', src, ...args, out])
		return await readFile(out)
	} finally {
		await rm(dir, { recursive: true, force: true })
	}
}

const chunk = (id: string, data: Buffer) => {
	const head = Buffer.alloc(8)
	head.write(id, 0, 'latin1')
	head.writeUInt32LE(data.length, 4)
	return Buffer.concat([head, data, Buffer.alloc(data.length % 2)])
}

/** Sisipkan nama pack & author ke file WebP (metadata EXIF yang dibaca WhatsApp). */
export const addStickerMetadata = (webp: Buffer, { pack = '', author = '', emojis = [] }: StickerOptions): Buffer => {
	const json = Buffer.from(JSON.stringify({ 'sticker-pack-id': 'habibih-official-bailys', 'sticker-pack-name': pack, 'sticker-pack-publisher': author, emojis }))
	const exif = Buffer.concat([Buffer.from('49492a00080000000100415707000000000016000000', 'hex'), json])
	exif.writeUInt32LE(json.length, 14)

	const chunks: { id: string; data: Buffer }[] = []
	for (let at = 12; at + 8 <= webp.length;) {
		const id = webp.toString('latin1', at, at + 4)
		const size = webp.readUInt32LE(at + 4)
		chunks.push({ id, data: webp.subarray(at + 8, at + 8 + size) })
		at += 8 + size + (size % 2)
	}
	let vp8x = chunks.find(c => c.id === 'VP8X')
	if (!vp8x) {
		const image = chunks.find(c => c.id === 'VP8 ' || c.id === 'VP8L')
		if (!image) throw new Error('[habibih] file WebP rusak')
		const lossless = image.id === 'VP8L'
		const bits = lossless ? image.data.readUInt32LE(1) : 0
		const width = lossless ? (bits & 0x3fff) + 1 : image.data.readUInt16LE(6) & 0x3fff
		const height = lossless ? ((bits >> 14) & 0x3fff) + 1 : image.data.readUInt16LE(8) & 0x3fff
		const data = Buffer.alloc(10)
		if (lossless && bits & (1 << 28)) data[0] = 0x10
		data.writeUIntLE(width - 1, 4, 3)
		data.writeUIntLE(height - 1, 7, 3)
		vp8x = { id: 'VP8X', data }
		chunks.unshift(vp8x)
	}
	vp8x.data = Buffer.from(vp8x.data)
	vp8x.data[0]! |= 0x08
	const body = Buffer.concat([Buffer.from('WEBP'), ...chunks.filter(c => c.id !== 'EXIF').map(c => chunk(c.id, c.data)), chunk('EXIF', exif)])
	const head = Buffer.alloc(8)
	head.write('RIFF', 0, 'latin1')
	head.writeUInt32LE(body.length, 4)
	return Buffer.concat([head, body])
}

const scale = (crop?: boolean) =>
	crop
		? `scale=${SIZE}:${SIZE}:force_original_aspect_ratio=increase,crop=${SIZE}:${SIZE}`
		: `scale=${SIZE}:${SIZE}:force_original_aspect_ratio=decrease,format=rgba,pad=${SIZE}:${SIZE}:(ow-iw)/2:(oh-ih)/2:color=#00000000`

const animated = async (input: Buffer, crop?: boolean): Promise<Buffer> => {
	// WhatsApp menolak stiker gerak di atas ±1 MB, jadi kualitas diturunkan bertahap.
	for (const [fps, quality] of [[15, 60], [12, 40], [10, 20], [8, 5]] as const) {
		const out = await convert(input, 'out.webp', ['-t', '8', '-vf', `fps=${fps},${scale(crop)}`, '-c:v', 'libwebp', '-loop', '0', '-an', '-q:v', String(quality), '-compression_level', '4'])
		if (out.length <= MAX_ANIMATED) return out
	}
	throw new Error('[habibih] video terlalu besar untuk stiker, coba yang lebih pendek')
}

/** Gambar, GIF, video, atau WebP → stiker WebP 512×512. */
export const toSticker = async (media: MediaInput, options: StickerOptions = {}, maxBytes?: number): Promise<Buffer> => {
	const input = await loadMedia(media, maxBytes)
	const mime = sniffMime(input) ?? ''
	let webp: Buffer
	if (mime === 'image/webp') webp = input
	else if (mime.startsWith('video/') || mime === 'image/gif') webp = await animated(input, options.crop)
	else {
		const sharp = await loadSharp()
		webp = sharp
			? await sharp(input).rotate().resize(SIZE, SIZE, { fit: options.crop ? 'cover' : 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 80 }).toBuffer()
			: await convert(input, 'out.webp', ['-frames:v', '1', '-vf', scale(options.crop), '-c:v', 'libwebp', '-q:v', '80'])
	}
	return addStickerMetadata(webp, options)
}

/** Gambar apa pun → PNG / JPEG berukuran kotak. @internal */
export const toImage = async (input: Buffer, format: 'png' | 'jpg', size: number): Promise<Buffer> => {
	const sharp = await loadSharp()
	if (!sharp) return convert(input, `out.${format}`, ['-frames:v', '1', '-vf', `scale=${size}:${size}`])
	const image = sharp(input).resize(size, size, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 0 } })
	return format === 'png' ? image.png().toBuffer() : image.flatten({ background: '#fff' }).jpeg({ quality: 80 }).toBuffer()
}

/** Stiker diam → PNG. */
export const stickerToImage = async (media: MediaInput): Promise<Buffer> => {
	const input = await loadMedia(media)
	const sharp = await loadSharp()
	return sharp ? sharp(input).png().toBuffer() : convert(input, 'out.png', ['-frames:v', '1'])
}

/** Audio / video apa pun → voice note OGG Opus. Butuh ffmpeg. */
export const toVoiceNote = async (media: MediaInput): Promise<Buffer> =>
	convert(await loadMedia(media), 'out.ogg', ['-vn', '-c:a', 'libopus', '-b:a', '64k', '-ac', '1', '-ar', '48000'])

/** Ambil suara dari video → MP3. Butuh ffmpeg. */
export const toMp3 = async (media: MediaInput): Promise<Buffer> =>
	convert(await loadMedia(media), 'out.mp3', ['-vn', '-c:a', 'libmp3lame', '-b:a', '128k'])
