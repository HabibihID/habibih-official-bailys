import { DisconnectReason, defaultReconnectPolicy, makeCacheableSignalKeyStore, WAMessageStatus } from 'baileys';
import { makeWASocket } from '../socket.js';
import { bareJid, collect, fetchThumbnail, isLid, isPn, phoneOf } from '../util.js';
import { openAuth } from './auth.js';
import { fromUnix, toNewChatQuota, toRestriction } from './limits.js';
import { Engine } from './types.js';
const toGroupInfo = (g) => ({
    id: g.id, name: g.subject, desc: g.desc, owner: g.ownerPn ?? g.owner, announce: !!g.announce, locked: !!g.restrict, raw: g,
    participants: g.participants.map(p => ({
        id: p.id,
        lid: isLid(p.id) ? p.id : p.lid,
        pn: isPn(p.id) ? p.id : p.phoneNumber,
        admin: !!p.admin || !!p.isAdmin,
        superadmin: p.admin === 'superadmin' || !!p.isSuperAdmin
    }))
});
const textOf = (v) => (typeof v === 'string' ? v : v?.text) || undefined;
const toChannelInfo = (c) => {
    const t = c.thread_metadata;
    const invite = t?.invite ?? c.invite;
    const followers = t?.subscribers_count ?? c.subscribers;
    return {
        id: c.id, name: textOf(t?.name) ?? c.name ?? '', description: textOf(t?.description) ?? c.description,
        followers: followers === undefined ? undefined : Number(followers),
        link: invite && `https://whatsapp.com/channel/${invite}`,
        role: c.viewer_metadata?.role, verified: (t?.verification ?? c.verification) === 'VERIFIED', raw: c
    };
};
const restrictionOf = ({ isActive, timeEnforcementEnds, enforcementType }) => toRestriction({ active: !!isActive, until: timeEnforcementEnds, type: enforcementType });
/** Satu catatan bisa memuat beberapa status, karena Baileys menggabungkan laporan yang datang berdekatan. */
const toReceipts = ({ key, receipt }) => {
    const times = { delivered: receipt.receiptTimestamp, read: receipt.readTimestamp, played: receipt.playedTimestamp };
    const by = receipt.userJid ?? bareJid(key.remoteJid);
    return Object.entries(times).flatMap(([status, time]) => {
        const at = fromUnix(Number(time));
        return at ? [{ key: { ...key, remoteJid: bareJid(key.remoteJid) }, by, status: status, at }] : [];
    });
};
/** Baileys mengubah objek pesannya sendiri saat ada edit/hapus, jadi simpan salinan. */
const snapshot = (msg) => ({ ...msg, key: { ...msg.key } });
export class BaileysEngine extends Engine {
    config;
    name = 'baileys';
    raw;
    auth;
    rounds = 0;
    stopping = false;
    /** QR sempat muncul di koneksi ini, artinya yang gagal adalah login, bukan jaringan. */
    loginOffered = false;
    constructor(config) {
        super();
        this.config = config;
    }
    get me() {
        const user = this.raw?.user;
        return user?.id ? { id: bareJid(user.id), lid: user.lid ? bareJid(user.lid) : undefined, name: user.name } : undefined;
    }
    isMe(jid) {
        return bareJid(jid) === this.me?.id || bareJid(jid) === this.me?.lid;
    }
    get connected() {
        return this.raw?.getStatus() === 'open' && !!this.me;
    }
    /** Sudah benar-benar tertaut? `creds.me` juga terisi saat pairing code baru diminta, jadi tidak cukup. */
    get paired() {
        return !!this.auth?.state.creds.account;
    }
    forgetPendingPairing() {
        const creds = this.auth.state.creds;
        if (creds.me && !this.paired) {
            creds.me = undefined;
            creds.pairingCode = undefined;
        }
    }
    reconnect = (ctx) => {
        if (this.stopping)
            return false;
        if (this.paired)
            return defaultReconnectPolicy({ ...ctx, isLoggedIn: true });
        this.forgetPendingPairing();
        if (ctx.statusCode === DisconnectReason.forbidden)
            return false;
        // Jaringan bermasalah sebelum QR muncul: coba terus, makin jarang.
        if (!this.loginOffered)
            return Math.min(30_000, 1000 * 2 ** Math.min(ctx.attempt - 1, 5));
        // QR / kode kedaluwarsa: mulai putaran baru sampai batasnya.
        this.loginOffered = false;
        return ++this.rounds < this.config.maxLoginRounds ? 1500 : false;
    };
    async start() {
        this.stopping = false;
        this.rounds = 0;
        this.auth = await openAuth(this.config.dir);
        this.forgetPendingPairing();
        const { state } = this.auth;
        const { logger, getMessage, getGroup, agent, options } = this.config;
        const sock = makeWASocket({
            logger,
            syncFullHistory: false,
            // Bot tidak butuh riwayat chat lama; tanpa ini koneksi jauh lebih cepat siap.
            shouldSyncHistoryMessage: () => false,
            markOnlineOnConnect: false,
            getMessage: async (key) => getMessage(key)?.message ?? undefined,
            cachedGroupMetadata: async (jid) => getGroup(jid)?.raw,
            ...(agent ? { agent: agent, fetchAgent: agent, options: { agent: agent } } : {}),
            ...options,
            auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
            autoConnect: false,
            reconnect: this.reconnect,
            // Auto-follow channel diurus Client, bukan wrapper soket.
            channels: false
        });
        this.raw = sock;
        this.bind(sock);
        // Kegagalan dilaporkan lewat event `close`.
        sock.connect().catch(() => { });
    }
    bind(sock) {
        const { ev } = sock;
        const guard = (fn) => async (...args) => {
            try {
                await fn(...args);
            }
            catch (e) {
                this.emit('error', e);
            }
        };
        let codeAsked = false;
        ev.on('creds.update', guard(() => this.auth?.save()));
        ev.on('connection.update', guard(async ({ connection, qr, lastDisconnect, reachoutTimeLock }) => {
            if (reachoutTimeLock)
                this.emit('restriction', restrictionOf(reachoutTimeLock));
            if (qr) {
                this.loginOffered = true;
                if (!this.config.usePairingCode)
                    this.emit('qr', qr);
                else if (!codeAsked) {
                    codeAsked = true;
                    this.emit('pairable');
                }
            }
            if (connection === 'connecting')
                this.emit('connecting');
            if (connection === 'open' && this.me) {
                this.rounds = 0;
                this.emit('open', this.me);
            }
            if (connection === 'close') {
                codeAsked = false;
                const code = lastDisconnect?.error?.output?.statusCode;
                // Status `reconnecting` baru terisi setelah event ini selesai.
                await new Promise(r => setImmediate(r));
                const reason = this.stopping ? 'stopped' : (code !== undefined && DisconnectReason[code]) || lastDisconnect?.error?.message || 'unknown';
                const loggedOut = code === DisconnectReason.loggedOut && !this.stopping;
                this.emit('close', { reason, code, willReconnect: sock.getStatus() === 'reconnecting' || sock.getStatus() === 'connecting' });
                if (loggedOut) {
                    await this.releaseAndForget();
                    this.emit('logout');
                }
            }
        }));
        ev.on('messages.upsert', guard(({ messages, type }) => {
            for (const original of messages) {
                const msg = snapshot(original);
                if (type === 'append' && msg.key.fromMe)
                    this.recordSent(msg);
                else if (type === 'notify' && msg.message)
                    this.emit('message', msg);
            }
        }));
        ev.on('messages.update', guard(updates => {
            for (const { key, update } of updates) {
                if (update.messageStubType === 1 && update.message === null)
                    this.emit('delete', key, update.key ?? key);
                else if (update.message?.editedMessage?.message)
                    this.emit('edit', key, update.message.editedMessage.message);
                this.reportRejection(key, update);
                for (const vote of update.pollUpdates ?? []) {
                    this.emit('vote', key, vote.pollUpdateMessageKey, (vote.vote?.selectedOptions ?? []));
                }
            }
        }));
        ev.on('message-receipt.update', guard(updates => {
            for (const update of updates)
                this.reportReceipt(update);
        }));
        ev.on('messages.reaction', guard(list => {
            for (const { key, reaction } of list)
                this.emit('reaction', key, reaction.text ?? '', reaction.key);
        }));
        ev.on('group-participants.update', guard(({ id, participants, action, author }) => {
            if (action !== 'modify')
                this.emit('participants', id, action, participants.map(p => p.id), author);
        }));
        ev.on('group.join-request', guard(r => {
            const jid = r.participant || r.participantPn;
            if (r.action === 'created' && jid)
                this.emit('joinRequest', r.id, { jid, phone: phoneOf(r.participantPn, jid), at: new Date(), method: r.method });
        }));
        ev.on('groups.update', guard(list => {
            for (const g of list)
                if (g.id)
                    this.emit('group', g.id);
        }));
        ev.on('call', guard(calls => {
            for (const c of calls) {
                if (c.status !== 'offer' || c.offline)
                    continue;
                this.emit('call', { id: c.id, from: c.from, phone: phoneOf(c.callerPn, c.from), isVideo: !!c.isVideo, isGroup: !!c.isGroup });
            }
        }));
    }
    /** Laporan yang datang tepat setelah pengiriman tidak punya event sendiri; Baileys menempelkannya di pesan ini. */
    recordSent(msg) {
        this.emit('sent', msg);
        this.reportRejection(msg.key, msg);
        for (const receipt of msg.userReceipt ?? [])
            this.reportReceipt({ key: msg.key, receipt });
    }
    reportRejection(key, { status, messageStubParameters }) {
        if (status !== WAMessageStatus.ERROR || !key.fromMe)
            return;
        this.emit('receipt', { key, by: bareJid(key.remoteJid), status: 'failed', code: messageStubParameters?.[0] ?? undefined });
    }
    reportReceipt(update) {
        // Perangkat lain milik nomor ini juga melapor; itu bukan lawan chat.
        if (!update.key.fromMe || this.isMe(update.receipt.userJid))
            return;
        for (const receipt of toReceipts(update))
            this.emit('receipt', receipt);
    }
    async disconnect() {
        const { raw, auth } = this;
        this.auth = undefined;
        await raw?.destroy();
        return auth;
    }
    async release() {
        const auth = await this.disconnect();
        await auth?.save().catch(() => { });
        auth?.close();
    }
    async releaseAndForget() {
        const auth = await this.disconnect();
        await auth?.clear();
    }
    async stop() {
        this.stopping = true;
        await this.release();
    }
    async logout() {
        this.stopping = true;
        await this.raw.logout().catch(() => { });
        await this.releaseAndForget();
        this.emit('logout');
    }
    requestPairingCode(phone, custom) {
        return this.raw.requestPairingCode(phone, custom);
    }
    async send(jid, content, options) {
        const sent = await this.raw.sendMessage(jid, content, options);
        if (!sent)
            return undefined;
        const msg = snapshot(sent);
        this.emit('sent', msg);
        return msg;
    }
    async download(msg, maxBytes) {
        // Lewat socket supaya memakai server media dari WhatsApp dan otomatis minta kirim ulang bila medianya kedaluwarsa.
        return collect(await this.raw.downloadMediaMessage(msg, 'stream', {}), maxBytes);
    }
    async read(keys) {
        await this.raw.readMessages(keys);
    }
    async presence(state, jid) {
        await this.raw.sendPresenceUpdate(state, jid);
    }
    async rejectCall(call) {
        await this.raw.rejectCall(call.id, call.from);
    }
    async limits() {
        const [timelock, quota] = await Promise.all([
            this.raw.fetchAccountReachoutTimelock(),
            this.raw.fetchNewChatMessageCap().catch(error => void this.config.logger.warn({ error }, 'kuota chat baru tidak tersedia'))
        ]);
        return {
            ...restrictionOf(timelock),
            newChats: toNewChatQuota({ total: quota?.total_quota, used: quota?.used_quota, status: quota?.capping_status, resetAt: fromUnix(quota?.cycle_end_timestamp) })
        };
    }
    async exists(phone) {
        const [hit] = (await this.raw.onWhatsApp(phone)) ?? [];
        return hit?.exists ? hit.jid : null;
    }
    avatar(jid) {
        return this.raw.profilePictureUrl(jid, 'image').catch(() => undefined);
    }
    async setAvatar(jid, image) {
        await this.raw.updateProfilePicture(jid, image);
    }
    async setProfile({ name, about }) {
        if (name !== undefined)
            await this.raw.updateProfileName(name);
        if (about !== undefined)
            await this.raw.updateProfileStatus(about);
    }
    async block(jid) {
        await this.raw.updateBlockStatus(jid, 'block');
    }
    async unblock(jid) {
        await this.raw.updateBlockStatus(jid, 'unblock');
    }
    async groupInfo(jid) {
        return toGroupInfo(await this.raw.groupMetadata(jid));
    }
    async groups() {
        return Object.values(await this.raw.groupFetchAllParticipating()).map(toGroupInfo);
    }
    async groupCreate(name, members) {
        return toGroupInfo(await this.raw.groupCreate(name, members));
    }
    async groupMembers(jid, members, action) {
        const result = await this.raw.groupParticipantsUpdate(jid, members, action);
        return result.map((r, i) => ({ jid: r.jid ?? members[i], ok: String(r.status) === '200', status: Number(r.status) }));
    }
    async groupUpdate(jid, { name, desc, announce, locked, ephemeral, approval }) {
        if (name !== undefined)
            await this.raw.groupUpdateSubject(jid, name);
        if (desc !== undefined)
            await this.raw.groupUpdateDescription(jid, desc);
        if (announce !== undefined)
            await this.raw.groupSettingUpdate(jid, announce ? 'announcement' : 'not_announcement');
        if (locked !== undefined)
            await this.raw.groupSettingUpdate(jid, locked ? 'locked' : 'unlocked');
        if (ephemeral !== undefined)
            await this.raw.groupToggleEphemeral(jid, ephemeral);
        if (approval !== undefined)
            await this.raw.groupJoinApprovalMode(jid, approval ? 'on' : 'off');
    }
    async groupInviteCode(jid) {
        return (await this.raw.groupInviteCode(jid)) ?? '';
    }
    async groupRevokeInvite(jid) {
        return (await this.raw.groupRevokeInvite(jid)) ?? '';
    }
    async groupInvite(code) {
        const { id, subject } = await this.raw.groupGetInviteInfo(code);
        const photoUrl = await this.raw.profilePictureUrl(id, 'preview').catch(() => undefined);
        return { id, name: subject, photo: await fetchThumbnail(photoUrl, this.config.agent) };
    }
    async groupJoin(code) {
        return (await this.raw.groupAcceptInvite(code)) ?? '';
    }
    async groupLeave(jid) {
        await this.raw.groupLeave(jid);
    }
    async groupRequests(jid) {
        return (await this.raw.groupRequestParticipantsList(jid)).map((r) => ({
            jid: r.jid,
            // `requestor` bisa orang yang mengajak, jadi nomornya hanya dipakai bila memang orang yang sama.
            phone: phoneOf(r.phone_number, r.jid, r.requestor === r.jid ? r.requestor_pn : undefined), at: r.request_time ? new Date(Number(r.request_time) * 1000) : undefined, method: r.request_method
        }));
    }
    async groupRequestsUpdate(jid, members, action) {
        const result = await this.raw.groupRequestParticipantsUpdate(jid, members, action);
        return result.map((r, i) => ({ jid: r.jid ?? members[i], ok: String(r.status) === '200', status: Number(r.status) }));
    }
    async channelInfo(by, key) {
        const info = await this.raw.newsletterMetadata(by, key);
        if (!info)
            throw new Error(`[habibih] channel "${key}" tidak ditemukan`);
        return toChannelInfo(info);
    }
    async channelCreate(name, description) {
        return toChannelInfo(await this.raw.newsletterCreate(name, description));
    }
    async channelUpdate(jid, { name, description, picture }) {
        if (name !== undefined)
            await this.raw.newsletterUpdateName(jid, name);
        if (description !== undefined)
            await this.raw.newsletterUpdateDescription(jid, description);
        if (picture)
            await this.raw.newsletterUpdatePicture(jid, picture);
    }
    async channelAction(jid, action) {
        const { raw } = this;
        await { follow: raw.newsletterFollow, unfollow: raw.newsletterUnfollow, mute: raw.newsletterMute, unmute: raw.newsletterUnmute }[action](jid);
    }
}
