import type { AnyMessageContent, MiscMessageGenerationOptions, WAMessage } from 'baileys';
import { type MediaInput } from './content.js';
export type AlbumItem = ({
    image: MediaInput;
} | {
    video: MediaInput;
}) & {
    caption?: string;
};
type Send = (jid: string, content: AnyMessageContent, options?: MiscMessageGenerationOptions) => Promise<WAMessage | undefined>;
/** Kirim beberapa foto/video sebagai satu album. Hasil: pesan induk lalu tiap media. */
export declare const sendAlbum: (send: Send, jid: string, items: AlbumItem[], caption?: string, options?: MiscMessageGenerationOptions) => Promise<(WAMessage | undefined)[]>;
export {};
