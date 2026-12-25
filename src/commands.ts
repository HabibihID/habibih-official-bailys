import { readdir } from 'node:fs/promises'
import { watch, type FSWatcher } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Client } from './client.js'
import type { Message } from './message.js'
import { LimitedMap, MB, MediaTooLargeError } from './util.js'

export type CommandHandler = (m: Message, client: Client) => unknown
export type CommandOptions = {
	description?: string
	category?: string
	/** Contoh pemakaian, dikirim bila argumen kurang. Mis. `'<teks>'`. */
	usage?: string
	/** Jumlah minimal argumen. */
	minArgs?: number
	/** Hanya owner. */
	owner?: boolean
	/** Hanya di grup. */
	group?: boolean
	/** Hanya di chat pribadi. */
	private?: boolean
	/** Pemakai harus admin grup (owner bot selalu boleh). */
	admin?: boolean
	/** Bot harus admin grup. */
	botAdmin?: boolean
	/** Jeda antar pemakaian per orang, dalam detik. */
	cooldown?: number
	/** Emoji reaksi selama command berjalan. */
	loading?: string
	/** Sembunyikan dari menu. */
	hidden?: boolean
}
export type Command = CommandOptions & { name: string | string[]; run: CommandHandler }
export type Middleware = (m: Message, next: () => Promise<void>) => unknown

export type Replies = {
	owner: string; group: string; private: string; admin: string; botAdmin: string
	cooldown: (seconds: number) => string
	usage: (example: string) => string
	/** Media melebihi `maxMediaMB`. */
	tooLarge: (maxMB: number) => string
	error: string
}
export const defaultReplies: Replies = {
	owner: 'Command ini khusus owner bot.',
	group: 'Command ini cuma bisa dipakai di grup.',
	private: 'Command ini cuma bisa dipakai di chat pribadi.',
	admin: 'Command ini khusus admin grup.',
	botAdmin: 'Jadikan bot admin dulu supaya command ini bisa jalan.',
	cooldown: s => `Tunggu ${s} detik lagi ya.`,
	usage: example => `Cara pakai: ${example}`,
	tooLarge: mb => `File terlalu besar, maksimal ${mb} MB.`,
	error: 'Maaf, ada error waktu menjalankan command ini.'
}

const namesOf = (c: Command) => [c.name].flat().map(n => n.toLowerCase())
const PLUGIN_EXT = new Set(['.js', '.mjs', '.cjs'])
const FILE_GONE = new Set(['ENOENT', 'ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND'])
const RELOAD_DELAY_MS = 150
const require = createRequire(import.meta.url)

export class CommandRouter {
	private readonly byName = new Map<string, Command>()
	private readonly middlewares: Middleware[] = []
	private readonly lastUse = new LimitedMap<string, number>(10_000)
	private readonly fileCommands = new Map<string, Command[]>()

	constructor(
		private readonly client: Client,
		private readonly prefixes: string[] | RegExp,
		private readonly replies: Replies
	) {}

	add(command: Command): void {
		for (const name of namesOf(command)) this.byName.set(name, command)
	}
	remove(command: Command): void {
		for (const name of namesOf(command)) if (this.byName.get(name) === command) this.byName.delete(name)
	}
	use(middleware: Middleware): void {
		this.middlewares.push(middleware)
	}
	/** Daftar command unik. */
	get list(): Command[] {
		return [...new Set(this.byName.values())]
	}

	/** Isi prefix/command/args di pesan. Hasil: command yang cocok, kalau ada. */
	match(m: Message): Command | undefined {
		const text = m.text.trimStart()
		let prefix: string | undefined
		if (this.prefixes instanceof RegExp) {
			const hit = this.prefixes.exec(text)
			if (hit?.index === 0) prefix = hit[0]
		} else prefix = this.prefixes.filter(p => text.startsWith(p)).sort((a, b) => b.length - a.length)[0]
		if (prefix === undefined) return undefined
		const [, name = '', query = ''] = /^\s*(\S+)\s*([\s\S]*)$/.exec(text.slice(prefix.length)) ?? []
		const command = this.byName.get(name.toLowerCase())
		if (!command) return undefined
		m.prefix = prefix
		m.command = name.toLowerCase()
		m.query = query.trim()
		m.args = m.query ? m.query.split(/\s+/) : []
		return command
	}

	/** Jalankan middleware lalu command. */
	async handle(m: Message, command: Command | undefined): Promise<void> {
		const run = async (i: number): Promise<void> => {
			const middleware = this.middlewares[i]
			if (middleware) await middleware(m, () => run(i + 1))
			else if (command) await this.execute(m, command)
		}
		await run(0)
	}

	private async denial(m: Message, c: Command): Promise<string | undefined> {
		const isOwner = this.client.isOwner(m)
		if (c.owner && !isOwner) return this.replies.owner
		if ((c.group || c.admin || c.botAdmin) && !m.isGroup) return this.replies.group
		if (c.private && m.isGroup) return this.replies.private
		if (c.admin && !isOwner && !(await this.client.isAdmin(m.chat, m.sender))) return this.replies.admin
		if (c.botAdmin && !(await this.client.isBotAdmin(m.chat))) return this.replies.botAdmin
		if ((c.minArgs ?? 0) > m.args.length) return this.replies.usage(`${m.prefix}${m.command} ${c.usage ?? '<teks>'}`)
		if (c.cooldown && !isOwner) {
			const key = `${namesOf(c)[0]}|${m.sender}`
			const wait = (this.lastUse.get(key) ?? 0) + c.cooldown * 1000 - Date.now()
			if (wait > 0) return this.replies.cooldown(Math.ceil(wait / 1000))
			this.lastUse.set(key, Date.now())
		}
		return undefined
	}

	private async execute(m: Message, c: Command): Promise<void> {
		const start = performance.now()
		const done = (status: 'ok' | 'denied' | 'error', extra: { reason?: string; error?: unknown } = {}) =>
			this.client.emit('command', { message: m, name: m.command, ms: Math.round(performance.now() - start), status, ...extra })
		try {
			const denied = await this.denial(m, c)
			if (denied) {
				done('denied', { reason: denied })
				return void (await m.reply(denied))
			}
			// Reaksi tidak ditunggu supaya command langsung jalan.
			if (c.loading) m.react(c.loading).catch(() => {})
			await c.run(m, this.client)
			done('ok')
			if (c.loading) m.react('').catch(() => {})
		} catch (e) {
			if (c.loading) m.react('❌').catch(() => {})
			// Kesalahan pemakai, bukan bug: cukup dijawab.
			if (e instanceof MediaTooLargeError) {
				done('denied', { reason: 'file terlalu besar' })
				return void (await m.reply(this.replies.tooLarge(Math.round(e.maxBytes / MB))).catch(() => {}))
			}
			done('error', { error: e })
			this.client.reportError(e, `command ${m.command}`)
			if (this.replies.error) await m.reply(this.replies.error).catch(() => {})
		}
	}

	private async loadFile(file: string): Promise<void> {
		let mod: any
		if (extname(file) === '.cjs') {
			delete require.cache[file]
			mod = require(file)
		} else mod = await import(`${pathToFileURL(file).href}?t=${Date.now()}`)
		const exported = mod.default ?? mod
		const commands: Command[] = [exported].flat().filter(c => c && c.name && typeof c.run === 'function')
		if (!commands.length) throw new TypeError(`[habibih] ${file} harus export default { name, run } atau array-nya`)
		// Versi lama baru dilepas setelah versi baru berhasil dimuat.
		this.unloadFile(file)
		this.fileCommands.set(file, commands)
		commands.forEach(c => this.add(c))
	}
	private unloadFile(file: string): void {
		for (const command of this.fileCommands.get(file) ?? []) this.remove(command)
		this.fileCommands.delete(file)
	}
	/** Muat ulang file yang baru disimpan; file yang sudah dihapus dilepas command-nya. */
	private async reloadFile(file: string): Promise<void> {
		try {
			await this.loadFile(file)
		} catch (e: any) {
			if (FILE_GONE.has(e?.code)) this.unloadFile(file)
			else this.client.reportError(e, `plugin ${basename(file)}`)
		}
	}

	/** Muat semua file command di folder (termasuk subfolder). `watch: true` memuat ulang saat file disimpan. */
	async loadDir(dir: string, { watch: live = false } = {}): Promise<{ loaded: number; watcher?: FSWatcher }> {
		const root = resolve(dir)
		let loaded = 0
		for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
			const file = join(entry.parentPath, entry.name)
			if (!entry.isFile() || !PLUGIN_EXT.has(extname(file))) continue
			try {
				await this.loadFile(file)
				loaded++
			} catch (e) {
				this.client.reportError(e, `plugin ${entry.name}`)
			}
		}
		return live ? { loaded, watcher: this.watchDir(root) } : { loaded }
	}

	private watchDir(root: string): FSWatcher {
		const timers = new Map<string, NodeJS.Timeout>()
		const watcher = watch(root, { recursive: true }, (_, name) => {
			if (!name || !PLUGIN_EXT.has(extname(name))) return
			const file = join(root, name)
			// Editor sering menulis file beberapa kali untuk sekali simpan.
			clearTimeout(timers.get(file))
			timers.set(file, setTimeout(() => {
				timers.delete(file)
				void this.reloadFile(file)
			}, RELOAD_DELAY_MS))
		})
		watcher.on('error', e => this.client.reportError(e, 'plugin watcher'))
		return watcher
	}
}
