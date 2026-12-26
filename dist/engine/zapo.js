import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { bareJid, collect, fetchThumbnail, isGroup, isLid, isPn, LimitedMap, phoneOf } from '../util.js';
import { fromUnix, toNewChatQuota, toRestriction } from './limits.js';
import { Engine } from './types.js';
import { ZapoContent } from './zapo-content.js';
const REVOKE = 0;
const RESTRICTION_NOTICE = 'NotificationUserReachoutTimelockUpdate';
const DROP_CHECK_MS = 500;
const SECRET_TTL = 30 * 24 * 60 * 60_000;
const toGroupInfo = (g) => ({
    id: g.jid, name: g.subject, desc: g.desc, owner: g.ownerPhoneNumber ?? g.owner, announce: g.announce, locked: g.restrict, raw: g,
    participants: g.participants.map(p => ({
        id: p.jid,
        lid: isLid(p.jid) ? p.jid : p.lid,
        pn: isPn(p.jid) ? p.jid : p.phoneNumber,
        admin: p.isAdmin || p.isSuperAdmin,
        superadmin: p.isSuperAdmin
    }))
});
const toChannelInfo = (c) => ({
    id: c.jid, name: c.name ?? '', description: c.description || undefined, followers: c.subscribersCount,
    link: c.invite && `https://whatsapp.com/channel/${c.invite}`, role: c.viewerRole, verified: c.verification === 'VERIFIED', raw: c
});
const childOf = (node, tag) => (Array.isArray(node?.content) ? node.content.find(n => n.tag === tag) : undefined);
const toWAMessage = (e) => ({ key: { ...e.key }, message: e.message, pushName: e.pushName, messageTimestamp: e.timestampSeconds });
/** Logger zapo memakai urutan (pesan, konteks); pino memakai (konteks, pesan). */
const adaptLogger = (log) => {
    const level = (name) => (msg, ctx) => log[name](ctx ?? {}, msg);
    return { level: log.level, trace: level('trace'), debug: level('debug'), info: level('info'), warn: level('warn'), error: level('error'), child: (o) => adaptLogger(log.child(o)) };
};
const sentMessage = (jid, id, message) => ({ key: { remoteJid: jid, id, fromMe: true }, message, messageTimestamp: Math.floor(Date.now() / 1000) });
export class ZapoEngine extends Engine {
    config;
    name = 'zapo';
    raw;
    content;
    store;
    stopping = false;
    attempt = 0;
    rounds = 0;
    retryTimer;
    dropWatcher;
    /** Status terakhir yang sudah diumumkan. */
    online = false;
    /** Isi pesan yang sedang dikirim; zapo hanya mengembalikan ID-nya. */
    outgoing = new LimitedMap(200);
    constructor(config) {
        super();
        this.config = config;
    }
    get me() {
        const c = this.raw?.getCredentials();
        return c?.meJid ? { id: bareJid(c.meJid), lid: c.meLid ? bareJid(c.meLid) : undefined, name: c.meDisplayName ?? undefined } : undefined;
    }
    get connected() {
        return !!this.raw?.getState().connected && !!this.me;
    }
    get databaseFile() {
        return join(this.config.dir, 'zapo.sqlite');
    }
    async start() {
        this.stopping = false;
        this.rounds = this.attempt = 0;
        const [zapo, sqlite] = await Promise.all([import('zapo-js'), import('@zapo-js/store-sqlite')]).catch(e => {
            throw new Error('[habibih] mesin zapo butuh paket tambahan: npm i zapo-js @zapo-js/store-sqlite better-sqlite3', { cause: e });
        });
        await mkdir(this.config.dir, { recursive: true });
        const store = this.openStore(zapo, sqlite);
        const { agent, options, logger, maxMediaBytes } = this.config;
        this.store = store;
        this.raw = new zapo.WaClient({
            history: { enabled: false }, recoverFromClientTooOld: true,
            ...(agent ? { proxy: { ws: agent, mediaUpload: agent, mediaDownload: agent, linkPreview: agent } } : {}),
            ...options, store, sessionId: 'default'
        }, adaptLogger(logger));
        this.content = new ZapoContent(this.raw, logger, maxMediaBytes);
        this.bindConnection(this.raw);
        this.bindMessages(this.raw);
        this.bindGroupsAndCalls(this.raw);
        this.bindReceiptsAndLimits(this.raw);
        this.connect();
    }
    openStore(zapo, sqlite) {
        const backend = sqlite.createSqliteStore({ path: this.databaseFile, cacheTtlMs: { messageSecretMs: SECRET_TTL } });
        const messageSecret = sessionId => {
            const secrets = backend.caches.messageSecret(sessionId);
            // zapo mengosongkan cache ini tiap ditutup. Dibiarkan utuh; saat logout seluruh file database dihapus.
            secrets.clear = async () => { };
            return secrets;
        };
        const db = 'sqlite';
        return zapo.createStore({
            backends: { sqlite: { ...backend, caches: { ...backend.caches, messageSecret } } },
            providers: { auth: db, signal: db, preKey: db, session: db, identity: db, senderKey: db, appState: db, privacyToken: db, messages: 'none', threads: 'none', contacts: 'none' },
            // Kunci pembuka suara poll & reaksi terenkripsi; disimpan supaya tetap terbaca setelah restart.
            cacheProviders: { messageSecret: db }
        });
    }
    connect() {
        this.emit('connecting');
        // Kegagalan setelah socket terbuka juga datang lewat event `connection`; closed() mengabaikan laporan ganda.
        this.raw.connect().catch(e => {
            if (!this.stopping && !this.retryTimer)
                this.closed({ reason: String(e?.message ?? e), final: false });
        });
    }
    opened() {
        this.attempt = this.rounds = 0;
        clearTimeout(this.retryTimer);
        this.retryTimer = undefined;
        if (!this.me || this.online)
            return;
        this.online = true;
        this.emit('open', this.me);
        // zapo menyambung ulang sendiri tanpa event saat jaringan putus, jadi statusnya dipantau di sini.
        this.dropWatcher ??= setInterval(() => {
            const { connected } = this;
            if (this.stopping || this.retryTimer || connected === this.online)
                return;
            if (connected)
                return this.opened();
            this.online = false;
            this.emit('close', { reason: 'connectionLost', willReconnect: true });
            this.emit('connecting');
        }, DROP_CHECK_MS);
    }
    closed({ reason, code, final }) {
        if (this.retryTimer)
            return;
        this.online = false;
        const paired = !!this.me;
        const retry = !this.stopping && !final && (paired || ++this.rounds < this.config.maxLoginRounds);
        if (retry) {
            const delay = Math.min(30_000, 1000 * 2 ** Math.min(this.attempt++, 5)) + Math.random() * 250;
            this.retryTimer = setTimeout(() => {
                this.retryTimer = undefined;
                this.connect();
            }, delay);
        }
        this.emit('close', { reason: this.stopping ? 'stopped' : reason, code, willReconnect: retry });
    }
    bindConnection(client) {
        let codeAsked = false;
        client.on('auth_qr', ({ qr }) => {
            if (!this.config.usePairingCode)
                this.emit('qr', qr);
            else if (!codeAsked) {
                codeAsked = true;
                this.emit('pairable');
            }
        });
        client.on('connection', async (e) => {
            if (e.status === 'open')
                return this.opened();
            codeAsked = false;
            const final = e.isLogout || e.reason === 'stream_error_replaced' || e.reason === 'client_disconnected';
            this.closed({ reason: e.reason, code: typeof e.code === 'number' ? e.code : undefined, final });
            if (e.isLogout && !this.stopping) {
                await this.releaseAndForget().catch(err => this.emit('error', err));
                this.emit('logout');
            }
        });
        client.on('debug_client_error', ({ error }) => this.config.logger.warn({ error }, 'zapo client error'));
    }
    bindMessages(client) {
        client.on('message', e => {
            const reaction = e.message?.reactionMessage;
            if (reaction)
                return void this.emit('reaction', reaction.key, reaction.text ?? '', e.key);
            if (e.message)
                this.emit('message', toWAMessage(e));
        });
        client.on('message_send', e => {
            if (!e.id)
                return;
            this.outgoing.set(e.id, e.message);
            this.emit('sent', sentMessage(e.to, e.id, e.message));
        });
        client.on('message_protocol', e => {
            const p = e.protocolMessage;
            const isRevoke = p.type === REVOKE || (p.type == null && !!p.key);
            const target = { ...e.key, id: p.key?.id ?? '' };
            if (isRevoke)
                this.emit('delete', target, e.key);
            else if (p.editedMessage)
                this.emit('edit', target, p.editedMessage);
        });
        client.on('message_addon', e => {
            const target = { ...e.key, id: e.targetMessageId };
            const d = e.decrypted;
            if (d.kind === 'reaction')
                this.emit('reaction', target, d.reaction.text ?? '', e.key);
            else if (d.kind === 'message_edit')
                this.emit('edit', target, d.message);
            else if (d.kind === 'poll_vote')
                this.emit('vote', target, e.key, [...(d.pollVote.selectedOptions ?? [])]);
        });
    }
    bindGroupsAndCalls(client) {
        client.on('group', e => {
            if (!e.groupJid)
                return;
            if (['add', 'remove', 'promote', 'demote'].includes(e.action)) {
                this.emit('participants', e.groupJid, e.action, (e.participants ?? []).flatMap(p => p.jid ?? []), e.authorJid);
            }
            else if (e.action === 'created_membership_requests') {
                const requests = e.membershipRequests?.length ? e.membershipRequests : [{ jid: e.authorJid, phoneJid: undefined }];
                for (const r of requests) {
                    const jid = r.jid ?? r.phoneJid;
                    if (jid)
                        this.emit('joinRequest', e.groupJid, { jid, phone: phoneOf(r.phoneJid, jid), at: new Date(), method: e.requestMethod });
                }
            }
            else
                this.emit('group', e.groupJid);
        });
        client.on('call', e => {
            if (e.type !== 'offer' || e.offline || !e.callId)
                return;
            const from = e.callCreatorJid ?? e.chatJid ?? '';
            this.emit('call', { id: e.callId, from, phone: phoneOf(e.callerPnJid, from), isVideo: e.isVideo, isGroup: !!e.groupJid });
        });
    }
    bindReceiptsAndLimits(client) {
        client.on('receipt', e => this.reportReceipt(e));
        client.on('mex_notification', e => {
            if (e.operationName === RESTRICTION_NOTICE)
                this.reportRestriction(e);
        });
    }
    reportReceipt({ status, chatJid, participantJid, recipientJid, fromSelfDevice, messageIds, rawNode }) {
        const by = bareJid(participantJid ?? chatJid);
        // Laporan dari perangkat lain milik nomor ini bukan tanda bahwa lawan chat sudah membaca.
        const isOwnDevice = fromSelfDevice || !!recipientJid || by === this.me?.id || by === this.me?.lid;
        if (isOwnDevice || status === 'inactive')
            return;
        for (const id of messageIds) {
            this.emit('receipt', { key: { remoteJid: chatJid, id, fromMe: true }, by, status, at: fromUnix(rawNode.attrs.t) });
        }
    }
    /** zapo belum menerjemahkan pemberitahuan ini, jadi isinya dibaca dari data mentah. */
    reportRestriction(notice) {
        const state = notice.data?.xwa2_notify_account_reachout_timelock;
        if (state)
            this.emit('restriction', toRestriction({ active: !!state.is_active, until: fromUnix(state.time_enforcement_ends), type: state.enforcement_type }));
    }
    async release() {
        clearInterval(this.dropWatcher);
        this.dropWatcher = undefined;
        clearTimeout(this.retryTimer);
        this.retryTimer = undefined;
        await this.raw?.disconnect().catch(() => { });
        await this.store?.destroy().catch(() => { });
        this.store = undefined;
    }
    async releaseAndForget() {
        await this.release();
        await Promise.all(['', '-wal', '-shm'].map(suffix => rm(this.databaseFile + suffix, { force: true })));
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
        return this.raw.auth.requestPairingCode(phone, true, custom);
    }
    async send(jid, content, options = {}) {
        const c = content;
        if (c.react && jid.endsWith('@newsletter'))
            return this.reactInChannel(jid, c.react);
        const zapoOptions = this.toZapoOptions(c, options);
        const isNewStatusPost = options.groupStatus && !c.delete && !c.react;
        const converted = await (isNewStatusPost ? this.content.convertGroupStatus(c, options) : this.content.convert(jid, c, zapoOptions));
        const { id } = jid === 'status@broadcast'
            ? await this.raw.status.send({ content: converted, recipients: options.statusJidList ?? [], options: zapoOptions })
            : await this.raw.message.send(jid, converted, zapoOptions);
        const message = this.outgoing.get(id);
        this.outgoing.delete(id);
        return sentMessage(jid, id, message);
    }
    toZapoOptions(c, options) {
        const { quoted, messageId, ephemeralExpiration, scheduledTimestamp: schedule, groupStatus } = options;
        const result = {};
        if (quoted)
            result.quote = this.toQuote(quoted);
        if (messageId)
            result.id = messageId;
        if (ephemeralExpiration)
            result.expirationSeconds = Number(ephemeralExpiration);
        if (schedule)
            result.scheduleAt = schedule instanceof Date ? Math.floor(schedule.getTime() / 1000) : schedule;
        if (c.viewOnce)
            result.viewOnce = true;
        if (c.mentions?.length)
            result.mentions = c.mentions;
        if (c.mentionAll || c.contextInfo)
            result.contextInfo = { raw: { ...c.contextInfo, ...(c.mentionAll ? { nonJidMentions: 1 } : {}) } };
        if (groupStatus)
            result.customNodes = [{ tag: 'meta', attrs: { is_group_status: 'true' } }];
        return result;
    }
    toQuote({ key, message }) {
        const author = key.participant ?? (key.fromMe ? this.me?.id : key.remoteJid);
        return { id: key.id, participant: author ?? undefined, remoteJid: key.remoteJid ?? undefined, message: message };
    }
    async reactInChannel(jid, { key, text }) {
        const serverId = Number(key.server_id ?? key.serverId);
        if (!serverId)
            throw new Error('[habibih] reaksi channel butuh pesan yang diterima dari channel itu');
        const { stanzaId } = await this.raw.newsletter.react({ newsletterJid: jid, parentMessageServerId: serverId, reactionCode: text ?? '', revoke: !text });
        return sentMessage(jid, stanzaId);
    }
    async download(msg, maxBytes) {
        const source = msg.message;
        const channel = msg.key.remoteJid?.endsWith('@newsletter');
        return collect(await (channel ? this.raw.newsletter.downloadMedia(source) : this.raw.message.download(source)), maxBytes);
    }
    async read(keys) {
        for (const k of keys)
            await this.raw.message.sendReceipt(k.remoteJid, k.id, { type: 'read', ...(k.participant ? { participant: k.participant } : {}) });
    }
    async presence(state, jid) {
        if (state === 'available' || state === 'unavailable')
            return this.raw.presence.send(state);
        await this.raw.presence.sendChatstate(jid, state === 'recording' ? { state: 'composing', media: 'audio' } : { state });
    }
    async rejectCall(call) {
        await this.raw.lowlevel.sendNode({
            tag: 'call',
            attrs: { from: this.raw.getCredentials().meJid, to: call.from },
            content: [{ tag: 'reject', attrs: { 'call-id': call.id, 'call-creator': call.from, count: '0' } }]
        });
    }
    async limits() {
        const [timelock, quota] = await Promise.all([
            this.raw.message.getReachoutTimelock(),
            this.raw.message.getNewChatMessageCapping().catch(error => void this.config.logger.warn({ error }, 'kuota chat baru tidak tersedia'))
        ]);
        return {
            ...toRestriction({ active: timelock.isActive, until: fromUnix(timelock.enforcementEndsAt), type: timelock.enforcementType }),
            newChats: toNewChatQuota({ total: quota?.totalQuota, used: quota?.usedQuota, status: quota?.cappingStatus, resetAt: fromUnix(quota?.cycleEndAt) })
        };
    }
    async exists(phone) {
        const [hit] = await this.raw.profile.getLidsByPhoneNumbers([phone]);
        return hit?.exists ? `${phone}@s.whatsapp.net` : null;
    }
    async avatar(jid) {
        return (await this.raw.profile.getProfilePicture(jid, 'image').catch(() => undefined))?.url;
    }
    async setAvatar(jid, image) {
        await this.raw.profile.setProfilePicture(image, isGroup(jid) ? jid : undefined);
    }
    async setProfile({ name, about }) {
        if (name !== undefined)
            await this.raw.profile.setPushName(name);
        if (about !== undefined)
            await this.raw.profile.setStatus(about);
    }
    async block(jid) {
        await this.raw.privacy.blockUser(jid);
    }
    async unblock(jid) {
        await this.raw.privacy.unblockUser(jid);
    }
    async groupInfo(jid) {
        return toGroupInfo(await this.raw.group.queryGroupMetadata(jid));
    }
    async groups() {
        return (await this.raw.group.queryAllGroups()).map(toGroupInfo);
    }
    async groupCreate(name, members) {
        return toGroupInfo(await this.raw.group.createGroup(name, members));
    }
    async groupMembers(jid, members, action) {
        const g = this.raw.group;
        const run = { add: g.addParticipants, remove: g.removeParticipants, promote: g.promoteParticipants, demote: g.demoteParticipants }[action];
        return (await run(jid, members)).map(r => ({ jid: r.jid, ok: r.status === 'ok', status: r.code }));
    }
    async groupUpdate(jid, { name, desc, announce, locked, ephemeral, approval }) {
        const g = this.raw.group;
        if (name !== undefined)
            await g.setSubject(jid, name);
        if (desc !== undefined)
            await g.setDescription(jid, desc || null, (await g.queryGroupMetadata(jid)).descId);
        if (announce !== undefined)
            await g.setSetting(jid, 'announcement', announce);
        if (locked !== undefined)
            await g.setSetting(jid, 'restrict', locked);
        if (ephemeral !== undefined)
            await g.setEphemeralDuration(jid, ephemeral);
        if (approval !== undefined)
            await g.setSetting(jid, 'membership_approval_mode', approval);
    }
    groupInviteCode(jid) {
        return this.raw.group.queryInviteCode(jid);
    }
    async groupRevokeInvite(jid) {
        return (await this.raw.group.revokeInvite(jid)).code;
    }
    async groupInvite(code) {
        const { jid, subject } = await this.raw.group.queryGroupInviteInfo(code);
        const picture = await this.raw.profile.getProfilePicture(jid, 'preview').catch(() => undefined);
        return { id: jid, name: subject, photo: await fetchThumbnail(picture?.url, this.config.agent) };
    }
    async groupJoin(code) {
        return (await this.raw.group.joinGroupViaLink(code)).groupJid;
    }
    async groupLeave(jid) {
        await this.raw.group.leaveGroup([jid]);
    }
    async groupRequests(jid) {
        return (await this.raw.group.queryMembershipApprovalRequests(jid)).map(r => ({
            jid: r.jid, phone: phoneOf(r.jid, r.requestor === r.jid ? r.requestorPhone : undefined), at: r.requestTime ? new Date(r.requestTime * 1000) : undefined, method: r.requestMethod
        }));
    }
    async groupRequestsUpdate(jid, members, action) {
        // Fungsi bawaan zapo tidak mengembalikan hasil per orang, jadi permintaannya dikirim langsung.
        const result = await this.raw.lowlevel.query({
            tag: 'iq', attrs: { to: jid, type: 'set', xmlns: 'w:g2' },
            content: [{ tag: 'membership_requests_action', attrs: {}, content: [{ tag: action, attrs: {}, content: members.map(m => ({ tag: 'participant', attrs: { jid: m } })) }] }]
        });
        if (result.attrs.type === 'error')
            throw new Error(`[habibih] WhatsApp menolak permintaan (${childOf(result, 'error')?.attrs.code ?? '?'})`);
        const done = childOf(childOf(result, 'membership_requests_action'), action)?.content;
        return (Array.isArray(done) ? done : []).map((p, i) => ({ jid: p.attrs.jid ?? members[i], ok: !p.attrs.error, status: Number(p.attrs.error ?? 200) }));
    }
    async channelInfo(by, key) {
        const info = await (by === 'jid' ? this.raw.newsletter.fetch(key) : this.raw.newsletter.fetchByInvite(key));
        if (!info.jid)
            throw new Error(`[habibih] channel "${key}" tidak ditemukan`);
        return toChannelInfo(info);
    }
    async channelCreate(name, description) {
        return toChannelInfo(await this.raw.newsletter.create({ name, description }));
    }
    async channelUpdate(jid, change) {
        await this.raw.newsletter.update(jid, change);
    }
    async channelAction(jid, action) {
        const n = this.raw.newsletter;
        if (action === 'follow' || action === 'unfollow')
            await n[action](jid);
        else
            await n.mute({ newsletterJid: jid, mute: action === 'mute' });
    }
}
