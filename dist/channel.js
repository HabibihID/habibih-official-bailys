import { loadMedia } from './util.js';
const inviteCodeOf = (link) => link.replace(/^https?:\/\/(www\.)?whatsapp\.com\/channel\//, '').split(/[/?#]/)[0];
/** Semua aksi untuk satu channel. */
export const channelActions = (client, idOrLink) => {
    const { engine } = client;
    const target = idOrLink.trim();
    const isJid = target.endsWith('@newsletter');
    const info = () => (isJid ? engine.channelInfo('jid', target) : engine.channelInfo('invite', inviteCodeOf(target)));
    let resolvedJid;
    const jid = () => {
        if (isJid)
            return Promise.resolve(target);
        resolvedJid ??= info().then(c => c.id);
        // Gagal sekali jangan diingat, supaya panggilan berikutnya mencoba lagi.
        resolvedJid.catch(() => { resolvedJid = undefined; });
        return resolvedJid;
    };
    const act = (action) => async () => engine.channelAction(await jid(), action);
    return {
        info,
        /** Kirim ke channel. Bot harus owner atau admin channel. */
        send: async (content, options) => client.send(await jid(), content, options),
        follow: act('follow'), unfollow: act('unfollow'), mute: act('mute'), unmute: act('unmute'),
        setName: async (name) => engine.channelUpdate(await jid(), { name }),
        setDescription: async (description) => engine.channelUpdate(await jid(), { description }),
        setAvatar: async (image) => engine.channelUpdate(await jid(), { picture: await loadMedia(image, client.maxMediaBytes) })
    };
};
