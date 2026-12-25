import { generateMessageIDV2 } from 'baileys';
import { LimitedMap, sleep } from './util.js';
const POLL_MS = 50;
const undelivered = (reason) => new Error(`[habibih] pesan tidak terkirim: ${reason}`);
/** Pengiriman yang tahan koneksi putus: pesan ditahan, lalu dikirim berurutan setelah pulih. */
export class Outbox {
    getEngine;
    timeoutMs;
    waiting = [];
    /** Pengiriman susulan per chat, dijalankan satu per satu supaya urutannya tetap. */
    replays = new Map();
    ownIds = new LimitedMap(3000);
    sendCount = 0;
    pollTimer;
    /** Alasan koneksi berhenti untuk seterusnya, bila ada. */
    closedReason = 'client.start() belum dipanggil';
    constructor(getEngine, timeoutMs) {
        this.getEngine = getEngine;
        this.timeoutMs = timeoutMs;
    }
    open() {
        this.closedReason = undefined;
    }
    /** Koneksi tidak akan pulih: semua yang menunggu langsung gagal. */
    close(reason) {
        this.closedReason ??= reason;
        for (const send of this.waiting.splice(0))
            send.reject(undelivered(this.closedReason));
    }
    /** Apakah pesan ini dikirim oleh bot sendiri, termasuk yang pengirimannya masih berjalan. */
    isOwn(id) {
        return this.ownIds.has(id);
    }
    /** ID pesan tetap sama di tiap percobaan supaya penerima tidak melihat pesan ganda. */
    async deliver(jid, content, options = {}) {
        const deadline = Date.now() + this.timeoutMs;
        const order = this.sendCount++;
        let messageId = options.messageId;
        for (;;) {
            const hadToWait = await this.waitForConnection(order, deadline);
            const engine = this.getEngine();
            messageId ??= generateMessageIDV2(engine.me?.id);
            // Dicatat sebelum dikirim: WhatsApp bisa memantulkan pesan ini sebelum pengirimannya selesai.
            this.ownIds.set(messageId, true);
            const send = () => engine.send(jid, content, { ...options, messageId });
            try {
                return await (hadToWait ? this.replayInOrder(jid, send) : send());
            }
            catch (e) {
                // Status koneksi baru berubah sesaat setelah pengiriman gagal.
                await sleep(20);
                if (engine.connected || this.closedReason || Date.now() >= deadline)
                    throw e;
            }
        }
    }
    waitForConnection(order, deadline) {
        if (this.closedReason)
            return Promise.reject(undelivered(this.closedReason));
        if (this.getEngine().connected && !this.waiting.length)
            return Promise.resolve(false);
        return new Promise((resolve, reject) => {
            this.waiting.push({ order, deadline, resolve: () => resolve(true), reject });
            this.waiting.sort((a, b) => a.order - b.order);
            this.pollTimer ??= setInterval(() => this.releaseWaiting(), POLL_MS);
        });
    }
    releaseWaiting() {
        if (this.getEngine().connected)
            for (const send of this.waiting.splice(0))
                send.resolve();
        const now = Date.now();
        for (const send of this.waiting.filter(s => s.deadline <= now)) {
            this.waiting.splice(this.waiting.indexOf(send), 1);
            send.reject(undelivered('koneksi belum pulih sampai batas waktu'));
        }
        if (this.waiting.length)
            return;
        clearInterval(this.pollTimer);
        this.pollTimer = undefined;
    }
    replayInOrder(jid, send) {
        const result = (this.replays.get(jid) ?? Promise.resolve()).then(send);
        const settled = result.catch(() => { }).then(() => {
            if (this.replays.get(jid) === settled)
                this.replays.delete(jid);
        });
        this.replays.set(jid, settled);
        return result;
    }
}
