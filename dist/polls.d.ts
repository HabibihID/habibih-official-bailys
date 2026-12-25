import type { WAMessage } from 'baileys';
import type { Message } from './message.js';
/** Ingatan poll di disk. Suara dari WhatsApp hanya berisi hash pilihan, jadi daftar pilihannya harus disimpan sendiri. */
export declare class PollStore {
    private readonly db;
    constructor(dir: string);
    remember(m: Message): void;
    /** Bangun ulang pesan poll dari catatan. */
    find(id: string): WAMessage | undefined;
    flush(): void;
}
