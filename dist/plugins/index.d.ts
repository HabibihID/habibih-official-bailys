import type { Client } from '../client.js';
import type { FriendlyContent } from '../content.js';
import type { GroupInfo } from '../engine/types.js';
import type { Message } from '../message.js';
export { consoleLog, type ConsoleLogOptions } from './console.js';
type Enabled = (chat: string) => boolean | Promise<boolean>;
/** Hapus link dari non-admin. Bot harus admin. */
export declare const antiLink: ({ enabled, kick, allow, onlyGroupLinks, warning }?: {
    enabled?: Enabled;
    /** Keluarkan pengirimnya juga. */
    kick?: boolean;
    /** Domain yang boleh, mis. `['youtube.com']`. */
    allow?: string[];
    /** Hanya blokir link undangan grup WhatsApp. */
    onlyGroupLinks?: boolean;
    warning?: (m: Message) => FriendlyContent;
}) => (client: Client) => void;
/** Sambut anggota baru dan pamitan. Kembalikan `null` untuk tidak mengirim apa-apa. */
export declare const welcome: ({ enabled, join, leave }?: {
    enabled?: Enabled;
    join?: (who: string, group: GroupInfo) => FriendlyContent | null;
    leave?: (who: string, group: GroupInfo) => FriendlyContent | null;
}) => (client: Client) => void;
/** Tolak telepon masuk otomatis. */
export declare const antiCall: ({ message, block }?: {
    message?: FriendlyContent | null;
    block?: boolean;
}) => (client: Client) => void;
/** Tampilkan lagi pesan teks/media yang dihapus anggota. Beri tahu anggota grup kalau fitur ini aktif. */
export declare const antiDelete: ({ enabled }?: {
    enabled?: Enabled;
}) => (client: Client) => void;
