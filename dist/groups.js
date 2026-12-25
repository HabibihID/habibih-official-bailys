import { normalizeContent } from './content.js';
import { bareJid, LimitedMap, toJid } from './util.js';
const FRESH_MS = 5 * 60_000;
/** Info grup yang disimpan sebentar supaya tidak bertanya ke WhatsApp di tiap pesan. */
export class GroupDirectory {
    getEngine;
    cache = new LimitedMap(500);
    pending = new Map();
    constructor(getEngine) {
        this.getEngine = getEngine;
    }
    cached(jid) {
        const hit = this.cache.get(jid);
        return hit && Date.now() - hit.at < FRESH_MS ? hit.info : undefined;
    }
    /** Permintaan bersamaan untuk grup yang sama digabung jadi satu. */
    async fetch(jid) {
        let request = this.pending.get(jid);
        if (!request) {
            request = this.getEngine().groupInfo(jid).finally(() => this.pending.delete(jid));
            this.pending.set(jid, request);
        }
        const info = await request;
        this.cache.set(jid, { info, at: Date.now() });
        return info;
    }
    async info(jid) {
        return this.cached(jid) ?? this.fetch(jid);
    }
    forget(jid) {
        this.cache.delete(jid);
    }
    async isAdmin(group, jid) {
        const who = bareJid(jid);
        const { participants } = await this.info(group);
        return participants.some(p => p.admin && [p.id, p.lid, p.pn].some(id => id && bareJid(id) === who));
    }
}
/** Semua aksi untuk satu grup. */
export const groupActions = (client, directory, jid) => {
    const { engine } = client;
    const changeMembers = (action) => async (who) => {
        const result = await engine.groupMembers(jid, [who].flat().map(toJid), action);
        directory.forget(jid);
        return result;
    };
    const decide = (action) => async (who) => {
        const jids = [who].flat().map(r => toJid(typeof r === 'string' ? r : r.jid));
        return jids.length ? engine.groupRequestsUpdate(jid, jids, action) : [];
    };
    const update = async (change) => {
        await engine.groupUpdate(jid, change);
        directory.forget(jid);
    };
    const inviteLink = (code) => `https://chat.whatsapp.com/${code}`;
    return {
        info: (fresh) => client.groupInfo(jid, fresh),
        add: changeMembers('add'), kick: changeMembers('remove'), promote: changeMembers('promote'), demote: changeMembers('demote'),
        /** Semua anggota boleh kirim pesan. */
        open: () => update({ announce: false }),
        /** Hanya admin yang boleh kirim pesan. */
        close: () => update({ announce: true }),
        /** Hanya admin yang boleh ubah info grup. */
        lock: () => update({ locked: true }),
        unlock: () => update({ locked: false }),
        setName: (name) => update({ name }),
        setDescription: (desc) => update({ desc }),
        setAvatar: (image) => client.setAvatar(image, jid),
        /** Pesan sementara, dalam detik. 0 = mati. */
        setDisappearing: (seconds) => update({ ephemeral: seconds }),
        link: async () => inviteLink(await engine.groupInviteCode(jid)),
        revokeLink: async () => inviteLink(await engine.groupRevokeInvite(jid)),
        /** Anggota baru harus disetujui admin (`true`) atau bebas masuk (`false`). */
        setApproval: (on) => update({ approval: on }),
        /** Daftar orang yang menunggu persetujuan. */
        requests: () => engine.groupRequests(jid),
        /** Terima permintaan: satu JID, beberapa JID, atau hasil `requests()`. */
        approve: decide('approve'),
        reject: decide('reject'),
        leave: () => engine.groupLeave(jid),
        /** Mention semua anggota tanpa menampilkan daftar nama. */
        hideTag: async (content, options) => {
            const mentions = (await directory.info(jid)).participants.map(p => p.id);
            return client.send(jid, { ...normalizeContent(content), mentions }, options);
        }
    };
};
