import { type MiscMessageGenerationOptions } from 'baileys';
import type { WaClient, WaSendMessageContent, WaSendMessageOptions } from 'zapo-js';
import { type ILogger } from '../util.js';
export type ZapoSendOptions = {
    -readonly [K in keyof WaSendMessageOptions]: WaSendMessageOptions[K];
};
/** Konten Baileys berupa gabungan puluhan tipe; di sini cukup dikenali dari nama field-nya. */
type BaileysContent = Record<string, any>;
/** Menerjemahkan konten bergaya Baileys ke konten yang dimengerti zapo. */
export declare class ZapoContent {
    private readonly client;
    private readonly logger;
    private readonly maxMediaBytes;
    constructor(client: WaClient, logger: ILogger, maxMediaBytes: number);
    /** Sebagian konten (edit, forward) disampaikan lewat `options`, jadi objek itu ikut diisi. */
    convert(jid: string, c: BaileysContent, options: ZapoSendOptions): Promise<WaSendMessageContent>;
    /** `linkPreview: null` berarti tanpa pratinjau; bila tidak diisi, zapo membaca halaman link-nya sendiri. */
    private convertText;
    /** Postingan status grup. Bungkusnya dibuat sendiri karena zapo belum punya tipe khusus. */
    convertGroupStatus(c: BaileysContent, { backgroundColor, font }: MiscMessageGenerationOptions): Promise<WaSendMessageContent>;
    private loadWithMime;
    private convertMedia;
    private convertStickerPack;
    private convertInteractive;
    private readonly uploadHeader;
    private uploadAsMessage;
    private buildWithoutMedia;
}
export {};
