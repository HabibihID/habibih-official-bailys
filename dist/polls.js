import { join } from 'node:path';
import { JsonDB } from './db.js';
const MAX_POLLS = 1000;
/** Ingatan poll di disk. Suara dari WhatsApp hanya berisi hash pilihan, jadi daftar pilihannya harus disimpan sendiri. */
export class PollStore {
    db;
    constructor(dir) {
        this.db = new JsonDB(join(dir, 'polls.json'), { polls: {} });
    }
    remember(m) {
        const { polls } = this.db.data;
        if (m.type !== 'poll' || polls[m.id])
            return;
        const poll = Object.values(m.content ?? {}).find((v) => v?.options);
        if (!poll)
            return;
        polls[m.id] = {
            chat: m.chat, name: poll.name ?? '', options: poll.options.map((o) => o.optionName), fromMe: m.fromMe, at: Date.now(),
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
