import { useMultiFileAuthState, useSqliteAuthState } from 'baileys';
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
const hasBuiltinSqlite = major > 22 || (major === 22 && minor >= 16);
/**
 * Simpan sesi di SQLite bawaan Node (tahan mati listrik), atau file JSON di Node lama.
 * Sesi yang sudah ada selalu dipakai lagi dengan format asalnya.
 */
export const openAuth = async (dir) => {
    await mkdir(dir, { recursive: true });
    const db = join(dir, 'auth.db');
    const files = join(dir, 'auth');
    const useDb = existsSync(db) || (hasBuiltinSqlite && !existsSync(join(files, 'creds.json')));
    if (useDb) {
        const { state, saveCreds, close } = await useSqliteAuthState({ dbPath: db, ...(hasBuiltinSqlite ? { driver: 'node:sqlite' } : {}) });
        return {
            state, save: saveCreds, close,
            clear: async () => {
                close();
                await Promise.all(['', '-wal', '-shm', '-journal'].map(s => rm(db + s, { force: true })));
            }
        };
    }
    const { state, saveCreds } = await useMultiFileAuthState(files);
    return { state, save: saveCreds, close: () => { }, clear: () => rm(files, { recursive: true, force: true }) };
};
