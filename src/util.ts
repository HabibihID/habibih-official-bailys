import http, { type Agent, type IncomingMessage } from 'node:http'
import https from 'node:https'
import type { UserFacingSocketConfig } from 'baileys'
import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import type { MediaInput } from './content.js'

/** Logger bergaya pino, sama dengan yang dipakai Baileys. */
export type ILogger = NonNullable<UserFacingSocketConfig['logger']>

/** `62812-3456-789` / `+62 812 3456 789` → `628123456789`. Nomor lokal (0812…) ditolak karena WhatsApp butuh kode negara. */
export const normalizePhone = (input: string | number): string => {
	const digits = String(input).replace(/\D/g, '')
	if (digits.startsWith('0')) throw new TypeError(`[habibih] nomor "${input}" harus pakai kode negara, contoh 62812xxxxxxx`)
	if (digits.length < 7 || digits.length > 15) throw new TypeError(`[habibih] nomor "${input}" tidak valid`)
	return digits
}

/** Nomor biasa atau JID → JID. */
export const toJid = (input: string): string => (input.includes('@') ? input : `${normalizePhone(input)}@s.whatsapp.net`)

/** Buang nomor device: `628xx:12@s.whatsapp.net` → `628xx@s.whatsapp.net`. */
export const bareJid = (jid: string | null | undefined): string => {
	if (!jid) return ''
	const [user = '', server = ''] = jid.split('@')
	return `${user.split(':')[0]!.split('_')[0]}@${server === 'c.us' ? 's.whatsapp.net' : server}`
}
export const isGroup = (jid?: string | null) => !!jid?.endsWith('@g.us')
export const isPn = (jid?: string | null) => !!jid?.endsWith('@s.whatsapp.net')
export const isLid = (jid?: string | null) => !!jid?.endsWith('@lid')
export const jidUser = (jid: string) => bareJid(jid).split('@')[0]!
/** Nomor HP dari JID pertama yang berupa nomor (bukan LID). */
export const phoneOf = (...jids: (string | null | undefined)[]): string | undefined => {
	const pn = jids.find(isPn)
	return pn ? jidUser(pn) : undefined
}
/** Teks mention: `@628xx`. Pakai bersama `mentions: [jid]`. */
export const tag = (jid: string) => `@${jidUser(jid)}`

export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

/** Map dengan batas isi; entri paling lama dibuang dulu, jadi memori tidak naik terus. */
export class LimitedMap<K, V> extends Map<K, V> {
	constructor(private readonly max: number) {
		super()
	}
	override set(key: K, value: V) {
		this.delete(key)
		super.set(key, value)
		if (this.size > this.max) this.delete(this.keys().next().value as K)
		return this
	}
}

/** EventEmitter yang listener-nya tidak bisa menjatuhkan proses: error sync maupun async masuk ke `onListenerError`. */
export class SafeEmitter<Events extends Record<string, any[]>> {
	private readonly ee = new EventEmitter().setMaxListeners(0)
	protected onListenerError(error: unknown, event: string): void {
		console.error(`[habibih] error di listener "${event}":`, error)
	}
	on<E extends keyof Events & string>(event: E, fn: (...args: Events[E]) => unknown): this {
		this.ee.on(event, fn as any)
		return this
	}
	once<E extends keyof Events & string>(event: E, fn: (...args: Events[E]) => unknown): this {
		this.ee.once(event, fn as any)
		return this
	}
	off<E extends keyof Events & string>(event: E, fn: (...args: Events[E]) => unknown): this {
		this.ee.off(event, fn as any)
		return this
	}
	listenerCount(event: keyof Events & string): number {
		return this.ee.listenerCount(event)
	}
	removeAllListeners(): this {
		this.ee.removeAllListeners()
		return this
	}
	emit<E extends keyof Events & string>(event: E, ...args: Events[E]): boolean {
		const listeners = this.ee.rawListeners(event)
		for (const fn of listeners) {
			try {
				const result: any = fn.apply(this, args)
				if (typeof result?.catch === 'function') result.catch((e: unknown) => this.onListenerError(e, event))
			} catch (e) {
				this.onListenerError(e, event)
			}
		}
		return listeners.length > 0
	}
}

/** Media melebihi batas. `code` tetap `MEDIA_TOO_LARGE` supaya mudah dicek di script. */
export class MediaTooLargeError extends Error {
	readonly code = 'MEDIA_TOO_LARGE'
	constructor(readonly maxBytes: number) {
		super(`[habibih] file melebihi batas ${Math.round((maxBytes / MB) * 10) / 10} MB`)
	}
}
export const MB = 1024 * 1024

/** Kumpulkan stream menjadi Buffer; berhenti begitu melewati batas, jadi memori tidak sempat penuh. */
export const collect = async (stream: AsyncIterable<any>, maxBytes = Infinity): Promise<Buffer> => {
	const chunks: Buffer[] = []
	let size = 0
	for await (const chunk of stream) {
		size += chunk.length
		if (size > maxBytes) throw new MediaTooLargeError(maxBytes)
		chunks.push(Buffer.from(chunk))
	}
	return Buffer.concat(chunks)
}

const THUMBNAIL_MAX_BYTES = 256 * 1024
/** Unduh gambar kecil, lewat proxy bila ada. Hasil `undefined` bila gagal: pratinjau tanpa foto masih berguna. */
export const fetchThumbnail = async (url: string | null | undefined, agent?: Agent): Promise<Buffer | undefined> => {
	if (!url) return undefined
	const { get } = url.startsWith('https:') ? https : http
	const response = await new Promise<IncomingMessage>((resolve, reject) => {
		get(url, { agent, signal: AbortSignal.timeout(3000) }, resolve).on('error', reject)
	}).catch(() => undefined)
	if (response?.statusCode !== 200) return void response?.resume()
	return collect(response, THUMBNAIL_MAX_BYTES).catch(() => undefined)
}

/** Baca media dari sumber apa pun menjadi Buffer, paling besar `maxBytes`. */
export const loadMedia = async (input: MediaInput, maxBytes = Infinity): Promise<Buffer> => {
	if (Buffer.isBuffer(input)) return input
	if (input instanceof Uint8Array) return Buffer.from(input)
	let source: any = input
	if (typeof source === 'object' && 'url' in source) source = String(source.url)
	if (typeof source === 'object' && 'stream' in source) source = source.stream
	if (typeof source === 'string') {
		if (/^https?:\/\//i.test(source)) {
			const res = await fetch(source, { signal: AbortSignal.timeout(60_000) })
			if (!res.ok) throw new Error(`[habibih] gagal ambil media (${res.status}) ${source}`)
			if (Number(res.headers.get('content-length') ?? 0) > maxBytes) {
				await res.body?.cancel()
				throw new MediaTooLargeError(maxBytes)
			}
			return res.body ? collect(res.body, maxBytes) : Buffer.alloc(0)
		}
		if (source.startsWith('data:')) return Buffer.from(source.slice(source.indexOf(',') + 1), 'base64')
		source = createReadStream(source.startsWith('file:') ? new URL(source) : source)
	}
	return collect(source as Readable, maxBytes)
}

/** Tebak mimetype dari byte awal file. */
export const sniffMime = (b: Buffer): string | undefined => {
	const ascii = (from: number, to: number) => b.toString('latin1', from, to)
	if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg'
	if (ascii(1, 4) === 'PNG') return 'image/png'
	if (ascii(0, 3) === 'GIF') return 'image/gif'
	if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
	if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'audio/wav'
	if (ascii(0, 4) === 'OggS') return 'audio/ogg; codecs=opus'
	if (ascii(0, 3) === 'ID3' || (b[0] === 0xff && (b[1]! & 0xe6) === 0xe2)) return 'audio/mpeg'
	if (ascii(4, 8) === 'ftyp') return ascii(8, 11) === 'M4A' ? 'audio/mp4' : 'video/mp4'
	if (ascii(0, 4) === '%PDF') return 'application/pdf'
	return undefined
}

/** Jalankan ffmpeg. Lokasi biner bisa diganti lewat env FFMPEG_PATH. */
export const ffmpeg = (args: string[], timeoutMs = 60_000): Promise<void> =>
	new Promise((resolve, reject) => {
		const proc = spawn(process.env.FFMPEG_PATH || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] })
		let stderr = ''
		const timer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs)
		proc.stderr.on('data', d => { stderr = (stderr + d).slice(-2000) })
		proc.on('error', (e: NodeJS.ErrnoException) => {
			clearTimeout(timer)
			reject(e.code === 'ENOENT' ? new Error('[habibih] ffmpeg belum terpasang. Termux: pkg install ffmpeg · Ubuntu: apt install ffmpeg') : e)
		})
		proc.on('close', code => {
			clearTimeout(timer)
			code === 0 ? resolve() : reject(new Error(`[habibih] ffmpeg gagal: ${stderr.trim() || `kode ${code}`}`))
		})
	})
