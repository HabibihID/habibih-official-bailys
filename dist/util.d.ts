import { type Agent } from 'node:http';
import type { UserFacingSocketConfig } from 'baileys';
import type { MediaInput } from './content.js';
/** Logger bergaya pino, sama dengan yang dipakai Baileys. */
export type ILogger = NonNullable<UserFacingSocketConfig['logger']>;
/** `62812-3456-789` / `+62 812 3456 789` → `628123456789`. Nomor lokal (0812…) ditolak karena WhatsApp butuh kode negara. */
export declare const normalizePhone: (input: string | number) => string;
/** Nomor biasa atau JID → JID. */
export declare const toJid: (input: string) => string;
/** Buang nomor device: `628xx:12@s.whatsapp.net` → `628xx@s.whatsapp.net`. */
export declare const bareJid: (jid: string | null | undefined) => string;
export declare const isGroup: (jid?: string | null) => boolean;
export declare const isPn: (jid?: string | null) => boolean;
export declare const isLid: (jid?: string | null) => boolean;
export declare const jidUser: (jid: string) => string;
/** Nomor HP dari JID pertama yang berupa nomor (bukan LID). */
export declare const phoneOf: (...jids: (string | null | undefined)[]) => string | undefined;
/** Teks mention: `@628xx`. Pakai bersama `mentions: [jid]`. */
export declare const tag: (jid: string) => string;
export declare const sleep: (ms: number) => Promise<void>;
/** Map dengan batas isi; entri paling lama dibuang dulu, jadi memori tidak naik terus. */
export declare class LimitedMap<K, V> extends Map<K, V> {
    private readonly max;
    constructor(max: number);
    set(key: K, value: V): this;
}
/** EventEmitter yang listener-nya tidak bisa menjatuhkan proses: error sync maupun async masuk ke `onListenerError`. */
export declare class SafeEmitter<Events extends Record<string, any[]>> {
    private readonly ee;
    protected onListenerError(error: unknown, event: string): void;
    on<E extends keyof Events & string>(event: E, fn: (...args: Events[E]) => unknown): this;
    once<E extends keyof Events & string>(event: E, fn: (...args: Events[E]) => unknown): this;
    off<E extends keyof Events & string>(event: E, fn: (...args: Events[E]) => unknown): this;
    listenerCount(event: keyof Events & string): number;
    removeAllListeners(): this;
    emit<E extends keyof Events & string>(event: E, ...args: Events[E]): boolean;
}
/** Media melebihi batas. `code` tetap `MEDIA_TOO_LARGE` supaya mudah dicek di script. */
export declare class MediaTooLargeError extends Error {
    readonly maxBytes: number;
    readonly code = "MEDIA_TOO_LARGE";
    constructor(maxBytes: number);
}
export declare const MB: number;
/** Kumpulkan stream menjadi Buffer; berhenti begitu melewati batas, jadi memori tidak sempat penuh. */
export declare const collect: (stream: AsyncIterable<any>, maxBytes?: number) => Promise<Buffer>;
/** Unduh gambar kecil, lewat proxy bila ada. Hasil `undefined` bila gagal: pratinjau tanpa foto masih berguna. */
export declare const fetchThumbnail: (url: string | null | undefined, agent?: Agent) => Promise<Buffer | undefined>;
/** Baca media dari sumber apa pun menjadi Buffer, paling besar `maxBytes`. */
export declare const loadMedia: (input: MediaInput, maxBytes?: number) => Promise<Buffer>;
/** Tebak mimetype dari byte awal file. */
export declare const sniffMime: (b: Buffer) => string | undefined;
/** Jalankan ffmpeg. Lokasi biner bisa diganti lewat env FFMPEG_PATH. */
export declare const ffmpeg: (args: string[], timeoutMs?: number) => Promise<void>;
