import makeBaileysSocket from 'baileys';
import { sendAlbum } from './album.js';
import { normalizeContent, warnButtons } from './content.js';
/** Pengganti langsung `makeWASocket` dari Baileys: semua fungsi asli tetap ada. */
export const makeWASocket = (config) => {
    const sock = makeBaileysSocket(config);
    const original = sock.sendMessage.bind(sock);
    const send = (jid, content, options) => original(jid, content, options);
    const patched = sock;
    patched.sendMessage = async (jid, content, options) => {
        const album = content?.album;
        if (Array.isArray(album))
            return (await sendAlbum(send, jid, album, content.caption, options))[0];
        return send(jid, warnButtons(normalizeContent(content)), options);
    };
    return patched;
};
