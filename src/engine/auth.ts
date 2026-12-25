import { useMultiFileAuthState, useSqliteAuthState, type AuthenticationState } from 'baileys'
import { existsSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

export type AuthStore = { state: AuthenticationState; save(): Promise<void>; close(): void; clear(): Promise<void> }

const [major = 0, minor = 0] = process.versions.node.split('.').map(Number)
const hasBuiltinSqlite = major > 22 || (major === 22 && minor >= 16)

/** Node menandai SQLite bawaannya "experimental"; pemberitahuan itu saja yang disembunyikan, peringatan lain tetap tampil. */
const withoutSqliteWarning = async <T>(run: () => Promise<T>): Promise<T> => {
	const original = process.emitWarning
	process.emitWarning = ((warning: string | Error, ...rest: any[]) => {
		if (!String((warning as Error)?.message ?? warning).startsWith('SQLite is an experimental feature')) (original as any).call(process, warning, ...rest)
	}) as typeof process.emitWarning
	try {
		return await run()
	} finally {
		process.emitWarning = original
	}
}

/**
 * Simpan sesi di SQLite bawaan Node (tahan mati listrik), atau file JSON di Node lama.
 * Sesi yang sudah ada selalu dipakai lagi dengan format asalnya.
 */
export const openAuth = async (dir: string): Promise<AuthStore> => {
	await mkdir(dir, { recursive: true })
	const db = join(dir, 'auth.db')
	const files = join(dir, 'auth')
	const useDb = existsSync(db) || (hasBuiltinSqlite && !existsSync(join(files, 'creds.json')))
	if (useDb) {
		const { state, saveCreds, close } = await withoutSqliteWarning(() => useSqliteAuthState({ dbPath: db, ...(hasBuiltinSqlite ? { driver: 'node:sqlite' as const } : {}) }))
		return {
			state, save: saveCreds, close,
			clear: async () => {
				close()
				await Promise.all(['', '-wal', '-shm', '-journal'].map(s => rm(db + s, { force: true })))
			}
		}
	}
	const { state, saveCreds } = await useMultiFileAuthState(files)
	return { state, save: saveCreds, close: () => {}, clear: () => rm(files, { recursive: true, force: true }) }
}
