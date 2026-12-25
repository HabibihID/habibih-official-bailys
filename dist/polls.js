import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { JsonDB } from './db.js';
const MAX_POLLS = 1000;
const pollBodyOf = (m) => Object.values(m.content ?? {}).find((body) => body?.options);
const optionNamesOf = (m) => pollBodyOf(m)?.options.map(o => o.optionName) ?? [];
/** Suara poll hanya berisi hash SHA-256 dari nama pilihan. */
export const pickedOptions = (poll, hashes) => {
    const picked = new Set(hashes.map(h => Buffer.from(h).toString('hex')));
    return optionNamesOf(poll).filter(name => picked.has(createHash('sha256').update(name).digest('hex')));
};
/** Ingatan poll di disk. Tanpa daftar pilihannya, suara yang datang setelah restart tidak bisa dibaca. */
export class PollStore {
    db;
    constructor(dir) {
        this.db = new JsonDB(join(dir, 'polls.json'), { polls: {} });
    }
    remember(m) {
        const { polls } = this.db.data;
        if (m.type !== 'poll' || polls[m.id])
            return;
        const body = pollBodyOf(m);
        if (!body)
            return;
        polls[m.id] = {
            chat: m.chat, name: body.name ?? '', options: optionNamesOf(m), fromMe: m.fromMe, at: Date.now(),
            ...(m.key.participant ? { participant: m.key.participant } : {})
        };
        const ids = Object.keys(polls);
        for (const id of ids.slice(0, ids.length - MAX_POLLS))
            delete polls[id];
        this.db.save();
    }
    /** Bangun ulang pesan poll dari catatan. */
    find(id) {
        const p = this.db.data.polls[id];
        return p && {
            key: { id, remoteJid: p.chat, fromMe: p.fromMe, ...(p.participant ? { participant: p.participant } : {}) },
            message: { pollCreationMessageV3: { name: p.name, options: p.options.map(optionName => ({ optionName })) } },
            messageTimestamp: Math.floor(p.at / 1000)
        };
    }
    flush() {
        this.db.flush();
    }
}
