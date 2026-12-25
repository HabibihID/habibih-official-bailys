import { buildInteractiveContent, buildListMessage, generateWAMessageContent, replyButtonsToInteractive, wrapGroupStatusMessage } from 'baileys';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { bareJid, collect, isGroup, isLid, isPn, LimitedMap, loadMedia, sniffMime } from '../util.js';
import { toImage, toSticker } from '../sticker.js';
import { Engine } from './types.js';
const MEDIA_KINDS = ['image', 'video', 'audio', 'document', 'sticker'];
const DEFAULT_MIME = { image: 'image/jpeg', video: 'video/mp4', audio: 'audio/mpeg', document: 'application/octet-stream', sticker: 'image/webp' };
const ALBUM_CHILD = 1;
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
const phoneOf = (...jids) => {
    const pn = jids.find(isPn);
    return pn && bareJid(pn).split('@')[0];
};
const toWAMessage = (e) => ({ key: { ...e.key }, message: e.message, pushName: e.pushName, messageTimestamp: e.timestampSeconds });
/** Logger zapo memakai urutan (pesan, konteks); pino memakai (konteks, pesan). */
const adaptLogger = (log) => {
    const level = (name) => (msg, ctx) => log[name](ctx ?? {}, msg);
    return { level: log.level, trace: level('trace'), debug: level('debug'), info: level('info'), warn: level('warn'), error: level('error'), child: (o) => adaptLogger(log.child(o)) };
};
export class ZapoEngine extends Engine {
    config;
    name = 'zapo';
    raw;
    store;
    stopping = false;
    attempt = 0;
    rounds = 0;
    timer;
    watcher;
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
    async start() {
        this.stopping = false;
        this.rounds = this.attempt = 0;
        const [zapo, sqlite] = await Promise.all([import('zapo-js'), import('@zapo-js/store-sqlite')]).catch(e => {
            throw new Error('[habibih] mesin zapo butuh paket tambahan: npm i zapo-js @zapo-js/store-sqlite better-sqlite3', { cause: e });
        });
        const { agent } = this.config;
        await mkdir(this.config.dir, { recursive: true });
        const db = 'sqlite';
        const backend = sqlite.createSqliteStore({ path: join(this.config.dir, 'zapo.sqlite'), cacheTtlMs: { messageSecretMs: SECRET_TTL } });
        const messageSecret = sessionId => {
            const secrets = backend.caches.messageSecret(sessionId);
            // zapo mengosongkan cache ini tiap ditutup. Dibiarkan utuh; saat logout seluruh file database dihapus.
            secrets.clear = async () => { };
            return secrets;
        };
        const store = zapo.createStore({
            backends: { sqlite: { ...backend, caches: { ...backend.caches, messageSecret } } },
            providers: { auth: db, signal: db, preKey: db, session: db, identity: db, senderKey: db, appState: db, privacyToken: db, messages: 'none', threads: 'none', contacts: 'none' },
            // Kunci pembuka suara poll & reaksi terenkripsi; disimpan supaya tetap terbaca setelah restart.
            cacheProviders: { messageSecret: db }
        });
        this.store = store;
        this.raw = new zapo.WaClient({ history: { enabled: false }, recoverFromClientTooOld: true, ...(agent ? { proxy: { ws: agent, mediaUpload: agent, mediaDownload: agent } } : {}), ...this.config.options, store, sessionId: 'default' }, adaptLogger(this.config.logger));
        this.bind(this.raw);
        this.connect();
    }
    connect() {
        this.emit('connecting');
        // Kegagalan setelah socket terbuka juga datang lewat event `connection`; retry() mengabaikan panggilan ganda.
        this.raw.connect().catch(e => {
            if (!this.stopping && !this.timer)
                this.closed({ reason: String(e?.message ?? e), final: false });
        });
    }
    opened() {
        this.attempt = this.rounds = 0;
        clearTimeout(this.timer);
        this.timer = undefined;
        if (!this.me || this.online)
            return;
        this.online = true;
        this.emit('open', this.me);
        // zapo menyambung ulang sendiri tanpa event saat jaringan putus, jadi statusnya dipantau di sini.
        this.watcher ??= setInterval(() => {
            const { connected } = this;
            if (this.stopping || this.timer || connected === this.online)
                return;
            if (connected)
                return this.opened();
            this.online = false;
            this.emit('close', { reason: 'connectionLost', willReconnect: true });
            this.emit('connecting');
        }, 500);
    }
    closed({ reason, code, final }) {
        if (this.timer)
            return;
        this.online = false;
        const paired = !!this.me;
        const retry = !this.stopping && !final && (paired || ++this.rounds < this.config.maxLoginRounds);
        if (retry) {
            const delay = Math.min(30_000, 1000 * 2 ** Math.min(this.attempt++, 5)) + Math.random() * 250;
            this.timer = setTimeout(() => {
                this.timer = undefined;
                this.connect();
            }, delay);
        }
        this.emit('close', { reason: this.stopping ? 'stopped' : reason, code, willReconnect: retry });
    }
    bind(client) {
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
            if (e.status === 'open') {
                return this.opened();
            }
            codeAsked = false;
            const final = e.isLogout || e.reason === 'stream_error_replaced' || e.reason === 'client_disconnected';
            this.closed({ reason: e.reason, code: typeof e.code === 'number' ? e.code : undefined, final });
            if (e.isLogout && !this.stopping) {
                await this.release(true).catch(err => this.emit('error', err));
                this.emit('logout');
            }
        });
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
            this.emit('sent', { key: { remoteJid: e.to, id: e.id, fromMe: true }, message: e.message, messageTimestamp: Math.floor(Date.now() / 1000) });
        });
        client.on('message_protocol', e => {
            const p = e.protocolMessage;
            const target = { ...e.key, id: p.key?.id ?? '' };
            if (p.type === 0 || (p.type == null && p.key))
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
            const pn = e.callerPnJid ?? (isPn(from) ? from : undefined);
            this.emit('call', { id: e.callId, from, phone: pn && bareJid(pn).split('@')[0], isVideo: e.isVideo, isGroup: !!e.groupJid });
        });
        client.on('debug_client_error', ({ error }) => this.config.logger.warn({ error }, 'zapo client error'));
    }
    async release(clear = false) {
        clearInterval(this.watcher);
        this.watcher = undefined;
        clearTimeout(this.timer);
        this.timer = undefined;
        await this.raw?.disconnect().catch(() => { });
        await this.store?.destroy?.().catch(() => { });
        this.store = undefined;
        if (clear)
            await Promise.all(['', '-wal', '-shm'].map(s => rm(join(this.config.dir, 'zapo.sqlite') + s, { force: true })));
    }
    async stop() {
        this.stopping = true;
        await this.release();
    }
    async logout() {
        this.stopping = true;
        await this.raw.logout().catch(() => { });
        await this.release(true);
        this.emit('logout');
    }
    requestPairingCode(phone, custom) {
        return this.raw.auth.requestPairingCode(phone, true, custom);
    }
    load(media) {
        return loadMedia(media, this.config.maxMediaBytes);
    }
    /** Isi postingan status grup. Bungkusnya harus dibuat sendiri karena zapo belum punya tipe khusus. */
    async groupStatus(c, options) {
        let message;
        const kind = ['image', 'video', 'audio'].find(k => c[k]);
        if (kind) {
            const media = await this.load(c[kind]);
            const mimetype = c.mimetype ?? sniffMime(media) ?? DEFAULT_MIME[kind];
            const up = await this.raw.message.upload(media, { type: kind === 'audio' && c.ptt ? 'ptt' : kind, mimetype });
            const extra = Object.fromEntries(['caption', 'seconds', 'ptt', 'gifPlayback', 'width', 'height'].flatMap(k => (c[k] === undefined ? [] : [[k, c[k]]])));
            message = { [`${kind}Message`]: { ...up, mimetype, ...extra } };
        }
        else if (c.text !== undefined) {
            message = await generateWAMessageContent({ text: c.text }, { logger: this.config.logger, backgroundColor: options.backgroundColor, font: options.font, upload: async () => { throw new Error('tidak dipakai'); } });
        }
        else
            throw new TypeError('[habibih] status grup di mesin zapo hanya mendukung teks, gambar, video, dan audio');
        return wrapGroupStatusMessage(message);
    }
    prepareMedia = async (input) => {
        const kind = MEDIA_KINDS.find(k => k in input);
        const media = await this.load(input[kind]);
        const mimetype = input.mimetype ?? sniffMime(media) ?? DEFAULT_MIME[kind];
        const up = await this.raw.message.upload(media, { type: kind, mimetype });
        return { [`${kind}Message`]: { ...up, mimetype, ...('fileName' in input ? { fileName: input.fileName } : {}) } };
    };
    /** Terjemahkan konten Baileys ke konten zapo. */
    async convert(jid, c, options) {
        if (c.edit)
            options.editKey = c.edit;
        if (c.react)
            return { type: 'reaction', emoji: c.react.text ?? '', target: c.react.key };
        if (c.delete)
            return { type: 'revoke', target: c.delete };
        if (c.pin)
            return { type: c.type === 2 ? 'unpin' : 'pin', target: c.pin, durationSecs: c.time };
        if (c.keep || c.unkeep)
            return { type: c.keep ? 'keep' : 'unkeep', target: c.keep ?? c.unkeep };
        if (c.forward) {
            options.forward = true;
            return c.forward.message;
        }
        const association = c.albumParentKey && { messageContextInfo: { messageAssociation: { associationType: ALBUM_CHILD, parentMessageKey: c.albumParentKey } } };
        for (const kind of MEDIA_KINDS) {
            if (!c[kind])
                continue;
            const media = await this.load(c[kind]);
            const mimetype = c.mimetype ?? sniffMime(media) ?? DEFAULT_MIME[kind];
            const { caption, fileName, gifPlayback, ptt, seconds, isAnimated, width, height } = c;
            const extra = Object.fromEntries(Object.entries({ caption, fileName, gifPlayback, ptt, seconds, isAnimated, width, height }).filter(([, v]) => v !== undefined));
            return { type: kind === 'video' && c.ptv ? 'ptv' : kind, media, mimetype, ...extra, ...association };
        }
        if (c.text !== undefined)
            return { type: 'text', text: c.text };
        if (c.poll)
            return { type: 'poll', name: c.poll.name, options: c.poll.values, selectableCount: c.poll.selectableCount ?? 0 };
        if (c.event) {
            const { startDate, endDate, location, isCancelled, call, messageSecret, ...rest } = c.event;
            return {
                type: 'event', ...rest, startTime: Math.floor(+startDate / 1000), ...(endDate ? { endTime: Math.floor(+endDate / 1000) } : {}),
                ...(isCancelled ? { isCanceled: true } : {}),
                ...(location ? { location: { latitude: location.degreesLatitude, longitude: location.degreesLongitude, name: location.name, address: location.address } } : {})
            };
        }
        if (c.stickerPack) {
            const { name, publisher, cover, stickers, packId, description } = c.stickerPack;
            const image = await this.load(cover);
            return {
                type: 'sticker-pack', name, publisher, stickerPackId: packId ?? crypto.randomUUID(), ...(description ? { packDescription: description } : {}),
                trayIcon: { media: await toImage(image, 'png', 96), fileName: 'tray.png' },
                coverThumbnail: await toImage(image, 'jpg', 252),
                stickers: await Promise.all(stickers.map(async (s, i) => ({ media: await toSticker(await this.load(s.data)), fileName: `${i}.webp`, emojis: s.emojis ?? [], mimetype: 'image/webp' })))
            };
        }
        const interactive = c.interactive ?? (c.replyButtons && replyButtonsToInteractive(c.replyButtons));
        if (interactive) {
            const copy = interactive.nativeFlow?.buttons?.some((b) => b.type === 'cta_copy' || b.name === 'cta_copy');
            const hasMedia = !!(interactive.header?.image || interactive.header?.video || interactive.header?.document);
            // Tombol salin di chat pribadi disembunyikan Android/iPhone tanpa bentuk khusus ini.
            const copyButtonFormat = copy && !isGroup(jid) ? (hasMedia ? 'wrapped' : 'offer') : 'interactive';
            const flow = interactive.nativeFlow && { nativeFlow: { copyButtonFormat, ...interactive.nativeFlow } };
            return (await buildInteractiveContent({ ...interactive, ...flow }, this.prepareMedia, this.config.logger));
        }
        if (c.list)
            return { listMessage: buildListMessage(c.list) };
        return (await generateWAMessageContent(c, {
            logger: this.config.logger,
            upload: async () => {
                throw new Error(`[habibih] konten { ${Object.keys(c).join(', ')} } belum didukung mesin zapo`);
            }
        }));
    }
    async send(jid, content, options = {}) {
        const c = content;
        const opts = {};
        const { quoted } = options;
        if (quoted) {
            const { remoteJid, participant, id } = quoted.key;
            opts.quote = { id: id, participant: participant ?? (quoted.key.fromMe ? this.me?.id : remoteJid) ?? undefined, remoteJid: remoteJid ?? undefined, message: quoted.message };
        }
        if (options.messageId)
            opts.id = options.messageId;
        if (options.ephemeralExpiration)
            opts.expirationSeconds = Number(options.ephemeralExpiration);
        if (options.scheduledTimestamp)
            opts.scheduleAt = options.scheduledTimestamp instanceof Date ? Math.floor(options.scheduledTimestamp.getTime() / 1000) : options.scheduledTimestamp;
        if (c.viewOnce)
            opts.viewOnce = true;
        if (c.mentions?.length)
            opts.mentions = c.mentions;
        if (c.mentionAll || c.contextInfo)
            opts.contextInfo = { raw: { ...c.contextInfo, ...(c.mentionAll ? { nonJidMentions: 1 } : {}) } };
        if (options.groupStatus)
            opts.customNodes = [{ tag: 'meta', attrs: { is_group_status: 'true' } }];
        if (c.react && jid.endsWith('@newsletter')) {
            const serverId = Number(c.react.key.server_id ?? c.react.key.serverId);
            if (!serverId)
                throw new Error('[habibih] reaksi channel butuh pesan yang diterima dari channel itu');
            const { stanzaId } = await this.raw.newsletter.react({ newsletterJid: jid, parentMessageServerId: serverId, reactionCode: c.react.text ?? '', revoke: !c.react.text });
            return { key: { remoteJid: jid, id: stanzaId, fromMe: true } };
        }
        const converted = options.groupStatus && !c.delete && !c.react ? await this.groupStatus(c, options) : await this.convert(jid, c, opts);
        const result = jid === 'status@broadcast'
            ? await this.raw.status.send({ content: converted, recipients: options.statusJidList ?? [], options: opts })
            : await this.raw.message.send(jid, converted, opts);
        const message = this.outgoing.get(result.id);
        this.outgoing.delete(result.id);
        return { key: { remoteJid: jid, id: result.id, fromMe: true }, message, messageTimestamp: Math.floor(Date.now() / 1000) };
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
    async block(jid, blocked) {
        await (blocked ? this.raw.privacy.blockUser(jid) : this.raw.privacy.unblockUser(jid));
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
    async groupInviteCode(jid, revoke = false) {
        return revoke ? (await this.raw.group.revokeInvite(jid)).code : this.raw.group.queryInviteCode(jid);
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
