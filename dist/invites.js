import { setTimeout as delay } from 'node:timers/promises';
import { LimitedMap } from './util.js';
const INVITE_LINK = /https?:\/\/chat\.whatsapp\.com\/(?:invite\/)?(\w{10,})[\w?=&-]*/;
const FRESH_MS = 5 * 60_000;
/** Pesan tidak boleh tertahan lama hanya demi pratinjau. */
const LOOKUP_TIMEOUT_MS = 3000;
const toPreview = (link, { name, photo }) => ({
    'canonical-url': link, 'matched-text': link, title: name, description: 'Undangan grup WhatsApp', jpegThumbnail: photo
});
/**
 * Pratinjau link undangan grup: nama dan foto grup.
 * Ditanyakan langsung ke WhatsApp, karena membaca halaman webnya butuh paket tambahan di Baileys dan gagal mengambil foto di zapo.
 */
export class InvitePreviews {
    getEngine;
    cache = new LimitedMap(200);
    constructor(getEngine) {
        this.getEngine = getEngine;
    }
    /** Konten tanpa link undangan, atau yang `linkPreview`-nya sudah diatur sendiri, dikembalikan apa adanya. */
    async addTo(content) {
        const { text, linkPreview } = content;
        if (typeof text !== 'string' || linkPreview !== undefined)
            return content;
        const [link, code] = INVITE_LINK.exec(text) ?? [];
        if (!link || !code)
            return content;
        const invite = await this.find(code);
        return invite ? { ...content, linkPreview: toPreview(link, invite) } : content;
    }
    async find(code) {
        const hit = this.cache.get(code);
        if (hit && Date.now() - hit.at < FRESH_MS)
            return hit.invite;
        const engine = this.getEngine();
        if (!engine?.connected)
            return undefined;
        // Link kedaluwarsa atau grup tertutup: pesannya tetap dikirim, hanya tanpa pratinjau.
        const lookup = engine.groupInvite(code).catch(() => undefined);
        const invite = await Promise.race([lookup, delay(LOOKUP_TIMEOUT_MS, undefined, { ref: false })]);
        if (invite)
            this.cache.set(code, { invite, at: Date.now() });
        return invite;
    }
}
