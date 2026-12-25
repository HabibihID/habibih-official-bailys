import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
const pending = new Set();
process.once('exit', () => pending.forEach(db => db.flush()));
/**
 * Database JSON kecil. Ubah `db.data` langsung lalu panggil `save()`.
 * Penulisan digabung dan atomik, jadi file tidak rusak kalau proses mati di tengah jalan.
 */
export class JsonDB {
    file;
    delayMs;
    data;
    timer;
    constructor(file, defaults, delayMs = 500) {
        this.file = file;
        this.delayMs = delayMs;
        mkdirSync(dirname(file), { recursive: true });
        let stored = {};
        try {
            stored = JSON.parse(readFileSync(file, 'utf8'));
        }
        catch (e) {
            if (e.code !== 'ENOENT') {
                renameSync(file, `${file}.rusak-${Date.now()}`);
                console.error(`[habibih] ${file} tidak terbaca, dipindah ke .rusak dan dibuat baru`);
            }
        }
        this.data = { ...defaults, ...stored };
    }
    save() {
        pending.add(this);
        this.timer ??= setTimeout(() => this.flush(), this.delayMs);
    }
    flush() {
        clearTimeout(this.timer);
        this.timer = undefined;
        pending.delete(this);
        writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data, null, 2));
        renameSync(`${this.file}.tmp`, this.file);
    }
}
