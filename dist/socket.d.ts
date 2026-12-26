import { type MiscMessageGenerationOptions, type UserFacingSocketConfig, type WAMessage, type WASocket } from 'baileys';
import { type AlbumItem } from './album.js';
import { type FriendlyContent } from './content.js';
export type HabibihSocket = Omit<WASocket, 'sendMessage'> & {
    /** Sama seperti Baileys, plus `buttons`, `sections`, `cards`, `album: [...]`, dan media berupa path/URL string. */
    sendMessage(jid: string, content: FriendlyContent | {
        album: AlbumItem[];
        caption?: string;
    }, options?: MiscMessageGenerationOptions): Promise<WAMessage | undefined>;
};
export type HabibihSocketConfig = UserFacingSocketConfig & {
    /** Saluran yang otomatis diikuti saat soket tersambung. Default lima saluran bawaan; `false` untuk mematikan. */
    channels?: string[] | false;
};
/** Pengganti langsung `makeWASocket` dari Baileys: semua fungsi asli tetap ada. */
export declare const makeWASocket: ({ channels, ...config }: HabibihSocketConfig) => HabibihSocket;
