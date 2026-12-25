import { type AnyMessageContent, type MiscMessageGenerationOptions, type WAMessage } from 'baileys';
import type { Engine } from './engine/types.js';
/** Pengiriman yang tahan koneksi putus: pesan ditahan, lalu dikirim berurutan setelah pulih. */
export declare class Outbox {
    private readonly getEngine;
    private readonly timeoutMs;
    private readonly waiting;
    /** Pengiriman susulan per chat, dijalankan satu per satu supaya urutannya tetap. */
    private readonly replays;
    private readonly ownIds;
    private sendCount;
    private pollTimer?;
    /** Alasan koneksi berhenti untuk seterusnya, bila ada. */
    private closedReason?;
    constructor(getEngine: () => Engine, timeoutMs: number);
    open(): void;
    /** Koneksi tidak akan pulih: semua yang menunggu langsung gagal. */
    close(reason: string): void;
    /** Apakah pesan ini dikirim oleh bot sendiri, termasuk yang pengirimannya masih berjalan. */
    isOwn(id: string): boolean;
    /** ID pesan tetap sama di tiap percobaan supaya penerima tidak melihat pesan ganda. */
    deliver(jid: string, content: AnyMessageContent, options?: MiscMessageGenerationOptions): Promise<WAMessage | undefined>;
    private waitForConnection;
    private releaseWaiting;
    private replayInOrder;
}
