import { bareJid } from './util.js';
/** Pertanyaan bot yang sedang menunggu jawaban seseorang di sebuah chat. */
export class Answers {
    waiting = new Map();
    /** Pertanyaan baru ke orang yang sama membatalkan pertanyaan sebelumnya. */
    waitFor(chat, sender, timeoutMs) {
        const key = `${chat}|${bareJid(sender)}`;
        this.waiting.get(key)?.(null);
        let settle;
        const promise = new Promise(resolve => {
            const timer = setTimeout(() => settle(null), timeoutMs);
            settle = answer => {
                clearTimeout(timer);
                if (this.waiting.get(key) === settle)
                    this.waiting.delete(key);
                resolve(answer);
            };
            this.waiting.set(key, settle);
        });
        return { promise, cancel: () => settle(null) };
    }
    /** Serahkan pesan ke pertanyaan yang menunggunya. Hasil `false` bila tidak ada. */
    accept(m) {
        const settle = this.waiting.get(`${m.chat}|${m.sender}`);
        settle?.(m);
        return !!settle;
    }
    cancelAll() {
        for (const settle of [...this.waiting.values()])
            settle(null);
    }
}
