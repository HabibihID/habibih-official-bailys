import type { WAMessage } from 'baileys';
import type { Message } from './message.js';
/** Suara poll hanya berisi hash SHA-256 dari nama pilihan. */
export declare const pickedOptions: (poll: Message, hashes: Uint8Array[]) => string[];
/** Ingatan poll di disk. Tanpa daftar pilihannya, suara yang datang setelah restart tidak bisa dibaca. */
export declare class PollStore {
    private readonly db;
    constructor(dir: string);
    remember(m: Message): void;
    /** Bangun ulang pesan poll dari catatan. */
    find(id: string): WAMessage | undefined;
    flush(): void;
}
