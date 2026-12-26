import type { AnyMessageContent } from 'baileys';
import type { Engine } from './engine/types.js';
/**
 * Pratinjau link undangan grup: nama dan foto grup.
 * Ditanyakan langsung ke WhatsApp, karena membaca halaman webnya butuh paket tambahan di Baileys dan gagal mengambil foto di zapo.
 */
export declare class InvitePreviews {
    private readonly getEngine;
    private readonly cache;
    constructor(getEngine: () => Engine | undefined);
    /** Konten tanpa link undangan, atau yang `linkPreview`-nya sudah diatur sendiri, dikembalikan apa adanya. */
    addTo(content: AnyMessageContent): Promise<AnyMessageContent>;
    private find;
}
