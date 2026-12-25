import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const pending = new Set<JsonDB<any>>()
process.once('exit', () => pending.forEach(db => db.flush()))

/**
 * Database JSON kecil. Ubah `db.data` langsung lalu panggil `save()`.
 * Penulisan digabung dan atomik, jadi file tidak rusak kalau proses mati di tengah jalan.
 */
export class JsonDB<T extends object> {
	data: T
	private timer?: NodeJS.Timeout

	constructor(private readonly file: string, defaults: T, private readonly delayMs = 500) {
		mkdirSync(dirname(file), { recursive: true })
		let stored = {}
		try {
			stored = JSON.parse(readFileSync(file, 'utf8'))
		} catch (e: any) {
			if (e.code !== 'ENOENT') {
				renameSync(file, `${file}.rusak-${Date.now()}`)
				console.error(`[habibih] ${file} tidak terbaca, dipindah ke .rusak dan dibuat baru`)
			}
		}
		this.data = { ...defaults, ...stored }
	}
	save(): void {
		pending.add(this)
		this.timer ??= setTimeout(() => this.flush(), this.delayMs)
	}
	flush(): void {
		clearTimeout(this.timer)
		this.timer = undefined
		pending.delete(this)
		writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data, null, 2))
		renameSync(`${this.file}.tmp`, this.file)
	}
}
