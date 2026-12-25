import type { MediaInput } from './content.js';
export type StickerOptions = {
    pack?: string;
    author?: string;
    emojis?: string[];
    /** `true` = potong jadi kotak penuh. Default: gambar utuh dengan tepi transparan. */
    crop?: boolean;
};
/** Sisipkan nama pack & author ke file WebP (metadata EXIF yang dibaca WhatsApp). */
export declare const addStickerMetadata: (webp: Buffer, { pack, author, emojis }: StickerOptions) => Buffer;
/** Gambar, GIF, video, atau WebP → stiker WebP 512×512. */
export declare const toSticker: (media: MediaInput, options?: StickerOptions, maxBytes?: number) => Promise<Buffer>;
/** Gambar apa pun → PNG / JPEG berukuran kotak. @internal */
export declare const toImage: (input: Buffer, format: 'png' | 'jpg', size: number) => Promise<Buffer>;
/** Stiker diam → PNG. */
export declare const stickerToImage: (media: MediaInput) => Promise<Buffer>;
/** Audio / video apa pun → voice note OGG Opus. Butuh ffmpeg. */
export declare const toVoiceNote: (media: MediaInput) => Promise<Buffer>;
/** Ambil suara dari video → MP3. Butuh ffmpeg. */
export declare const toMp3: (media: MediaInput) => Promise<Buffer>;
