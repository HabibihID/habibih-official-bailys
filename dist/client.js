import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { pino } from 'pino';
import { generateMessageIDV2 } from 'baileys';
import { sendAlbum } from './album.js';
import { CommandRouter, defaultReplies } from './commands.js';
import { normalizeContent, warnButtons } from './content.js';
import { BaileysEngine } from './engine/baileys.js';
import { Message } from './message.js';
import { PollStore } from './polls.js';
import { createProxyAgent } from './proxy.js';
import { toSticker, toVoiceNote } from './sticker.js';
import { bareJid, isGroup, LimitedMap, loadMedia, MB, normalizePhone, SafeEmitter, sleep, sniffMime, toJid } from './util.js';
const MINUTE = 60_000;
/** Isi yang bukan pesan chat; reaksi, vote, hapus, dan edit punya event sendiri. */
const NOT_CHAT = new Set(['unknown', 'senderKeyDistribution', 'protocol', 'reaction', 'encReaction', 'pollUpdate', 'keepInChat', 'pinInChat', 'secretEncrypted', 'encEventResponse', 'messageContextInfo']);
const authorOf = (key) => bareJid(key.participant || key.remoteJid);
export class Client extends SafeEmitter {
    /** Mesin yang dipakai. `client.engine.raw` = socket Baileys / WaClient asli. */
    engine;
    commands;
    options;
    owners;
    seen = new LimitedMap(3000);
    groupCache = new LimitedMap(500);
    groupPending = new Map();
    waiters = new Map();
    watchers = [];
    /** Pengiriman yang menunggu koneksi, urut sesuai datangnya. */
    queue = [];
    /** Pengiriman susulan per chat, dijalankan satu per satu supaya urutannya tetap. */
    replays = new Map();
    sendCount = 0;
    polls;
    queueTimer;
    /** Alasan koneksi berhenti untuk seterusnya, bila ada. */
    halted = 'client.start() belum dipanggil';
    constructor(options = {}) {
        super();
        if (options.phone)
            options = { ...options, phone: normalizePhone(options.phone) };
        if (options.pairingCode && !/^[A-Z0-9]{8}$/i.test(options.pairingCode))
            throw new TypeError('[habibih] pairingCode harus tepat 8 huruf/angka');
        if (options.session && !/^[\w.-]+$/.test(options.session))
            throw new TypeError('[habibih] nama session hanya boleh huruf, angka, titik, - dan _');
        this.options = options;
        this.owners = new Set([options.owner ?? []].flat().map(o => (o.includes('@lid') ? bareJid(o) : normalizePhone(o))));
        const { prefix = ['.', '!', '/', '#'] } = options;
        this.commands = new CommandRouter(this, prefix instanceof RegExp ? prefix : [prefix].flat(), { ...defaultReplies, ...options.replies });
    }
    /** @internal */
    get maxMediaBytes() { return (this.options.maxMediaMB ?? 100) * MB; }
    get me() { return this.engine?.me; }
    /** @internal */
    reportError(error, where) {
        if (this.listenerCount('error'))
            this.emit('error', error, where);
        else
            console.error(`[habibih] ${where}:`, error);
    }
    onListenerError(error, event) {
        if (event === 'error')
            console.error('[habibih] error di listener "error":', error);
        else
            this.reportError(error, `listener ${event}`);
    }
    // ── Koneksi ────────────────────────────────────────────────
    /** Mulai koneksi. Selesai begitu proses login berjalan; tunggu event `ready` atau `waitReady()`. */
    async start() {
        await this.engine?.stop();
        const { session = 'main', sessionsDir = './sessions', engine = 'baileys', logger, phone, proxy, maxLoginRounds = 5, engineOptions } = this.options;
        const dir = join(sessionsDir, session);
        this.polls = new PollStore(dir);
        const config = {
            dir, maxMediaBytes: this.maxMediaBytes,
            logger: logger ?? pino({ level: 'silent' }),
            usePairingCode: !!phone, maxLoginRounds, options: engineOptions,
            agent: proxy ? await createProxyAgent(proxy) : undefined,
            getMessage: (key) => this.seen.get(key.id ?? ''),
            getGroup: (jid) => this.freshGroup(jid)
        };
        this.engine = engine === 'zapo' ? new (await import('./engine/zapo.js')).ZapoEngine(config) : new BaileysEngine(config);
        this.bind(this.engine);
        this.halted = undefined;
        await this.engine.start();
        return this;
    }
    /** Tunggu sampai tersambung. Gagal bila koneksi berhenti untuk seterusnya. */
    waitReady() {
        return new Promise((resolve, reject) => {
            const done = () => this.off('ready', ok).off('close', bad);
            const ok = (me) => { done(); resolve(me); };
            const bad = (info) => {
                if (info.willReconnect)
                    return;
                done();
                reject(new Error(`[habibih] koneksi berhenti: ${info.reason}`));
            };
            this.on('ready', ok).on('close', bad);
        });
    }
    /** Putuskan tanpa logout. Sesi tetap tersimpan. */
    async stop() {
        this.watchers.splice(0).forEach(w => w.close());
        for (const resolve of [...this.waiters.values()])
            resolve(null);
        this.halt('bot dihentikan');
        await this.engine?.stop();
        this.polls?.flush();
    }
    /** Keluar dari perangkat tertaut dan hapus sesi. */
    async logout() {
        await this.engine.logout();
    }
    bind(engine) {
        const { printLogin = true, phone, pairingCode } = this.options;
        engine.on('qr', async (qr) => {
            this.emit('qr', qr);
            if (printLogin)
                console.log(`\nScan QR ini: WhatsApp > Perangkat tertaut > Tautkan perangkat\n${await qrToTerminal(qr)}`);
        });
        engine.on('pairable', async () => {
            const raw = await engine.requestPairingCode(phone, pairingCode?.toUpperCase());
            const code = raw.match(/.{1,4}/g).join('-');
            this.emit('code', code);
            if (printLogin)
                console.log(`\nPairing code: ${code}\nWhatsApp > Perangkat tertaut > Tautkan dengan nomor telepon\n`);
        });
        engine.on('connecting', () => void this.emit('connecting'));
        engine.on('open', me => void this.emit('ready', me));
        engine.on('close', info => {
            if (!info.willReconnect)
                this.halt(`koneksi berhenti (${info.reason})`);
            this.emit('close', info);
        });
        engine.on('logout', () => {
            this.halt('perangkat sudah logout');
            this.emit('logout');
        });
        engine.on('error', e => this.reportError(e, 'engine'));
        engine.onListenerError = (e, event) => this.reportError(e, `engine ${event}`);
        engine.on('sent', msg => {
            this.seen.set(msg.key.id ?? '', msg);
            this.polls?.remember(new Message(this, msg));
        });
        engine.on('message', msg => this.receive(msg));
        engine.on('reaction', (key, emoji, by) => void this.emit('reaction', { chat: by.remoteJid ?? key.remoteJid ?? '', sender: authorOf(by), emoji, key, message: this.lookup(key) }));
        engine.on('delete', (key, by) => void this.emit('delete', { chat: key.remoteJid ?? '', sender: authorOf(by), key, message: this.lookup(key) }));
        engine.on('edit', (key, content) => void this.emit('edit', { chat: key.remoteJid ?? '', key, message: this.lookup(key), edited: new Message(this, { key, message: content }) }));
        engine.on('vote', (key, by, hashes) => {
            const poll = this.lookup(key);
            const options = (Object.values(poll?.content ?? {}).find((v) => v?.options)?.options ?? []).map((o) => o.optionName);
            const picked = new Set(hashes.map(h => Buffer.from(h).toString('hex')));
            this.emit('vote', { chat: key.remoteJid ?? '', voter: authorOf(by), options: options.filter(o => picked.has(createHash('sha256').update(o).digest('hex'))), poll, key });
        });
        engine.on('participants', (group, action, members, author) => {
            this.groupCache.delete(group);
            this.emit('members', { group, action, members, author });
        });
        engine.on('group', group => void this.groupCache.delete(group));
        engine.on('joinRequest', (group, request) => {
            const g = this.group(group);
            this.emit('joinRequest', { ...request, group, approve: () => g.approve(request), reject: () => g.reject(request) });
        });
        engine.on('call', call => void this.emit('call', { ...call, reject: () => engine.rejectCall(call) }));
    }
    lookup(key) {
        const msg = this.seen.get(key.id ?? '') ?? this.polls?.find(key.id ?? '');
        return msg && new Message(this, msg);
    }
    async receive(raw) {
        const id = raw.key.id ?? '';
        // WhatsApp kadang mengirim pesan yang sama dua kali setelah reconnect.
        if (this.seen.has(id))
            return;
        const m = new Message(this, raw);
        if (!m.content || NOT_CHAT.has(m.type))
            return;
        this.seen.set(id, raw);
        this.polls?.remember(m);
        if (this.options.autoRead && !m.fromMe)
            m.read().catch(() => { });
        this.emit('message', m);
        if (m.fromMe && !this.options.self)
            return;
        const { maxAge = 60 } = this.options;
        if (maxAge && m.timestamp && Date.now() - m.timestamp > maxAge * 1000)
            return;
        const command = this.commands.match(m);
        if (!command) {
            const answer = this.waiters.get(`${m.chat}|${m.sender}`);
            if (answer)
                return answer(m);
        }
        try {
            await this.commands.handle(m, command);
        }
        catch (e) {
            this.reportError(e, 'middleware');
        }
    }
    /** Tunggu pesan berikutnya dari orang tertentu di chat tertentu. */
    waitFor(chat, sender, timeout = MINUTE) {
        const key = `${chat}|${bareJid(sender)}`;
        this.waiters.get(key)?.(null);
        let settle;
        const promise = new Promise(resolve => {
            const timer = setTimeout(() => settle(null), timeout);
            settle = m => {
                clearTimeout(timer);
                if (this.waiters.get(key) === settle)
                    this.waiters.delete(key);
                resolve(m);
            };
            this.waiters.set(key, settle);
        });
        return { promise, cancel: () => settle(null) };
    }
    command(first, second, third) {
        if (typeof first === 'object' && !Array.isArray(first))
            this.commands.add(first);
        else if (typeof second === 'function')
            this.commands.add({ name: first, run: second });
        else
            this.commands.add({ ...second, name: first, run: third });
        return this;
    }
    /** Pasang middleware `(m, next) => …` atau plugin `(client) => void`. */
    use(middleware) {
        this.commands.use(middleware);
        return this;
    }
    /** Pasang plugin bawaan / buatan sendiri. */
    plugin(...plugins) {
        for (const install of plugins)
            install(this);
        return this;
    }
    /** Muat semua command dari folder. */
    async loadCommands(dir, options) {
        const { loaded, watcher } = await this.commands.loadDir(dir, options);
        if (watcher)
            this.watchers.push(watcher);
        return loaded;
    }
    isOwner(m) {
        return (m.fromMe && !!this.options.self) || (!!m.phone && this.owners.has(m.phone)) || this.owners.has(m.sender);
    }
    // ── Kirim ──────────────────────────────────────────────────
    halt(reason) {
        this.halted ??= reason;
        for (const q of this.queue.splice(0))
            q.reject(new Error(`[habibih] pesan tidak terkirim: ${this.halted}`));
    }
    /** Selesai begitu koneksi siap, sesuai urutan pengiriman. Hasil `true` berarti sempat menunggu. */
    whenConnected(order, deadline) {
        if (this.halted)
            return Promise.reject(new Error(`[habibih] pesan tidak terkirim: ${this.halted}`));
        if (this.engine.connected && !this.queue.length)
            return Promise.resolve(false);
        return new Promise((resolve, reject) => {
            this.queue.push({ order, deadline, resolve: () => resolve(true), reject });
            this.queue.sort((a, b) => a.order - b.order);
            this.queueTimer ??= setInterval(() => this.drain(), 50);
        });
    }
    drain() {
        if (this.engine.connected)
            for (const q of this.queue.splice(0))
                q.resolve();
        const now = Date.now();
        for (let i = this.queue.length - 1; i >= 0; i--) {
            if (this.queue[i].deadline <= now)
                this.queue.splice(i, 1)[0].reject(new Error('[habibih] pesan tidak terkirim: koneksi belum pulih sampai batas waktu'));
        }
        if (this.queue.length)
            return;
        clearInterval(this.queueTimer);
        this.queueTimer = undefined;
    }
    replay(jid, send) {
        const result = (this.replays.get(jid) ?? Promise.resolve()).then(send);
        const settled = result.catch(() => { }).then(() => {
            if (this.replays.get(jid) === settled)
                this.replays.delete(jid);
        });
        this.replays.set(jid, settled);
        return result;
    }
    /**
     * Kirim konten resmi Baileys lewat mesin. Saat koneksi putus, pesan ditahan lalu dikirim setelah pulih.
     * ID pesan tetap sama di tiap percobaan supaya penerima tidak melihat pesan ganda.
     * @internal
     */
    async deliver(jid, content, options = {}) {
        const deadline = Date.now() + (this.options.queueTimeout ?? MINUTE);
        const order = this.sendCount++;
        let messageId = options.messageId;
        for (;;) {
            const waited = await this.whenConnected(order, deadline);
            messageId ??= generateMessageIDV2(this.me?.id);
            const send = () => this.engine.send(jid, content, { ...options, messageId });
            try {
                return await (waited ? this.replay(jid, send) : send());
            }
            catch (e) {
                await sleep(20);
                if (this.engine.connected || this.halted || Date.now() >= deadline)
                    throw e;
            }
        }
    }
    /** Kirim apa pun. `jid` boleh nomor biasa (`628…`) atau JID. */
    async send(jid, content, options = {}) {
        const to = toJid(jid);
        const { quoted, ...rest } = options;
        const ready = await this.prepare(warnButtons(normalizeContent(content)));
        const sent = await this.deliver(to, ready, { ...rest, ...(quoted ? { quoted: quoted instanceof Message ? quoted.raw : quoted } : {}) });
        return new Message(this, sent ?? { key: { remoteJid: to, id: randomUUID(), fromMe: true } });
    }
    /** Audio tanpa mimetype yang benar tidak bisa diputar di HP, jadi dideteksi (dan voice note dikonversi) di sini. */
    async prepare(content) {
        const c = content;
        if (!c.audio || c.mimetype)
            return content;
        let audio = await loadMedia(c.audio, this.maxMediaBytes);
        let mimetype = sniffMime(audio);
        if (c.ptt && mimetype !== 'audio/ogg; codecs=opus') {
            audio = await toVoiceNote(audio);
            mimetype = 'audio/ogg; codecs=opus';
        }
        return { ...c, audio, mimetype: mimetype === 'video/mp4' ? 'audio/mp4' : mimetype ?? 'audio/mpeg' };
    }
    /** Beberapa foto/video dalam satu album. */
    async sendAlbum(jid, items, { caption, ...options } = {}) {
        const { quoted, ...rest } = options;
        const sent = await sendAlbum((to, c, o) => this.deliver(to, c, o), toJid(jid), items, caption, { ...rest, ...(quoted ? { quoted: quoted instanceof Message ? quoted.raw : quoted } : {}) });
        return sent.filter(s => !!s).map(s => new Message(this, s));
    }
    /** Gambar / GIF / video pendek → stiker, lengkap dengan nama pack dan author. */
    async sendSticker(jid, media, { pack, author, emojis, crop, ...options } = {}) {
        return this.send(jid, { sticker: await toSticker(media, { pack, author, emojis, crop }, this.maxMediaBytes) }, options);
    }
    /** Posting status/story ke daftar kontak yang boleh melihat. */
    sendStatus(content, viewers, options = {}) {
        return this.send('status@broadcast', content, { ...options, broadcast: true, statusJidList: viewers.map(toJid) });
    }
    /** Posting status/story di grup. Terima teks, gambar, video, atau audio; tampil di lingkaran status grup, bukan di chat. */
    async sendGroupStatus(group, content, options = {}) {
        if (!isGroup(group))
            throw new TypeError(`[habibih] "${group}" bukan grup`);
        return this.send(group, content, { ...options, groupStatus: true });
    }
    /** Cek nomor terdaftar di WhatsApp. Hasil JID atau `null`. */
    exists(phone) {
        return this.engine.exists(normalizePhone(phone));
    }
    /** URL foto profil, atau `undefined` bila disembunyikan. */
    avatar(jid) {
        return this.engine.avatar(toJid(jid));
    }
    async setAvatar(image, group) {
        await this.engine.setAvatar(group ?? this.me.id, await loadMedia(image, this.maxMediaBytes));
    }
    setProfile(profile) { return this.engine.setProfile(profile); }
    block(jid) { return this.engine.block(toJid(jid), true); }
    unblock(jid) { return this.engine.block(toJid(jid), false); }
    // ── Grup ───────────────────────────────────────────────────
    freshGroup(jid) {
        const hit = this.groupCache.get(jid);
        return hit && Date.now() - hit.at < 5 * MINUTE ? hit.info : undefined;
    }
    /** Info grup, disimpan 5 menit dan otomatis disegarkan saat anggota/pengaturan berubah. */
    async groupInfo(jid, fresh = false) {
        const cached = fresh ? undefined : this.freshGroup(jid);
        if (cached)
            return cached;
        let pending = this.groupPending.get(jid);
        if (!pending) {
            pending = this.engine.groupInfo(jid).finally(() => this.groupPending.delete(jid));
            this.groupPending.set(jid, pending);
        }
        const info = await pending;
        this.groupCache.set(jid, { info, at: Date.now() });
        return info;
    }
    async isAdmin(group, jid) {
        const who = bareJid(jid);
        return (await this.groupInfo(group)).participants.some(p => p.admin && [p.id, p.lid, p.pn].some(j => j && bareJid(j) === who));
    }
    async isBotAdmin(group) {
        const { me } = this;
        if (!me)
            return false;
        return (await this.isAdmin(group, me.id)) || (!!me.lid && (await this.isAdmin(group, me.lid)));
    }
    /** Semua aksi grup dalam satu objek. */
    group(jid) {
        const e = this.engine;
        const members = (action) => async (who) => {
            const result = await e.groupMembers(jid, [who].flat().map(toJid), action);
            this.groupCache.delete(jid);
            return result;
        };
        const decide = (action) => async (who) => {
            const jids = [who].flat().map(w => toJid(typeof w === 'string' ? w : w.jid));
            return jids.length ? e.groupRequestsUpdate(jid, jids, action) : [];
        };
        const update = async (change) => {
            await e.groupUpdate(jid, change);
            this.groupCache.delete(jid);
        };
        return {
            info: (fresh) => this.groupInfo(jid, fresh),
            add: members('add'), kick: members('remove'), promote: members('promote'), demote: members('demote'),
            /** Semua anggota boleh kirim pesan. */
            open: () => update({ announce: false }),
            /** Hanya admin yang boleh kirim pesan. */
            close: () => update({ announce: true }),
            /** Hanya admin yang boleh ubah info grup. */
            lock: () => update({ locked: true }),
            unlock: () => update({ locked: false }),
            setName: (name) => update({ name }),
            setDescription: (desc) => update({ desc }),
            setAvatar: (image) => this.setAvatar(image, jid),
            /** Pesan sementara, dalam detik. 0 = mati. */
            setDisappearing: (seconds) => update({ ephemeral: seconds }),
            link: async () => `https://chat.whatsapp.com/${await e.groupInviteCode(jid)}`,
            revokeLink: async () => `https://chat.whatsapp.com/${await e.groupInviteCode(jid, true)}`,
            /** Anggota baru harus disetujui admin (`true`) atau bebas masuk (`false`). */
            setApproval: (on) => update({ approval: on }),
            /** Daftar orang yang menunggu persetujuan. */
            requests: () => e.groupRequests(jid),
            /** Terima permintaan: satu JID, beberapa JID, atau hasil `requests()`. */
            approve: decide('approve'),
            reject: decide('reject'),
            leave: () => e.groupLeave(jid),
            /** Mention semua anggota tanpa menampilkan daftar nama. */
            hideTag: async (content, options) => {
                const ids = (await this.groupInfo(jid)).participants.map(p => p.id);
                return this.send(jid, { ...normalizeContent(content), mentions: ids }, options);
            }
        };
    }
    groups() { return this.engine.groups(); }
    createGroup(name, members) { return this.engine.groupCreate(name, members.map(toJid)); }
    // ── Channel ────────────────────────────────────────────────
    /** Semua aksi channel. Terima JID (`…@newsletter`) atau link `https://whatsapp.com/channel/…`. */
    channel(idOrLink) {
        const e = this.engine;
        const key = idOrLink.trim();
        const invite = key.endsWith('@newsletter') ? undefined : key.replace(/^https?:\/\/(www\.)?whatsapp\.com\/channel\//, '').split(/[/?#]/)[0];
        const info = () => (invite ? e.channelInfo('invite', invite) : e.channelInfo('jid', key));
        let resolved;
        const id = () => {
            if (!invite)
                return Promise.resolve(key);
            resolved ??= info().then(c => c.id);
            resolved.catch(() => { resolved = undefined; });
            return resolved;
        };
        const act = (action) => async () => e.channelAction(await id(), action);
        return {
            info,
            /** Kirim ke channel. Bot harus owner atau admin channel. */
            send: async (content, options) => this.send(await id(), content, options),
            follow: act('follow'), unfollow: act('unfollow'), mute: act('mute'), unmute: act('unmute'),
            setName: async (name) => e.channelUpdate(await id(), { name }),
            setDescription: async (description) => e.channelUpdate(await id(), { description }),
            setAvatar: async (image) => e.channelUpdate(await id(), { picture: await loadMedia(image, this.maxMediaBytes) })
        };
    }
    createChannel(name, description) { return this.engine.channelCreate(name, description); }
    /** Gabung lewat link undangan atau kodenya. */
    joinGroup(link) {
        return this.engine.groupJoin(link.trim().replace(/^https?:\/\/chat\.whatsapp\.com\//, '').split(/[?/]/)[0]);
    }
}
const qrcode = async () => (await import('qrcode')).default;
const qrToTerminal = async (qr) => (await qrcode()).toString(qr, { type: 'terminal', small: true });
/** QR → `data:image/png;base64,…` untuk ditampilkan di web. */
export const qrToDataURL = async (qr) => (await qrcode()).toDataURL(qr, { margin: 2, width: 512 });
export const qrToBuffer = async (qr) => (await qrcode()).toBuffer(qr, { margin: 2, width: 512 });
