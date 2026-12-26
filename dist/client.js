import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { pino } from 'pino';
import { sendAlbum } from './album.js';
import { Answers } from './answers.js';
import { channelActions } from './channel.js';
import { DEFAULT_CHANNELS } from './channels.js';
import { CommandRouter, defaultReplies } from './commands.js';
import { normalizeContent, warnButtons } from './content.js';
import { BaileysEngine } from './engine/baileys.js';
import { GroupDirectory, groupActions } from './groups.js';
import { InvitePreviews } from './invites.js';
import { Message } from './message.js';
import { Outbox } from './outbox.js';
import { pickedOptions, PollStore } from './polls.js';
import { createProxyAgent } from './proxy.js';
import { qrToTerminal } from './qr.js';
import { toSticker, toVoiceNote } from './sticker.js';
import { bareJid, isGroup, LimitedMap, loadMedia, MB, normalizePhone, SafeEmitter, sniffMime, toJid } from './util.js';
const MINUTE = 60_000;
/** Isi yang bukan pesan chat; reaksi, vote, hapus, dan edit punya event sendiri. */
const NOT_CHAT = new Set(['unknown', 'senderKeyDistribution', 'protocol', 'reaction', 'encReaction', 'pollUpdate', 'keepInChat', 'pinInChat', 'secretEncrypted', 'encEventResponse', 'messageContextInfo']);
const VOICE_NOTE_MIME = 'audio/ogg; codecs=opus';
const withRawQuote = ({ quoted, ...rest }) => quoted ? { ...rest, quoted: quoted instanceof Message ? quoted.raw : quoted } : rest;
const authorOf = (key) => bareJid(key.participant || key.remoteJid);
export class Client extends SafeEmitter {
    /** Mesin yang dipakai. `client.engine.raw` = socket Baileys / WaClient asli. */
    engine;
    commands;
    options;
    owners;
    invites = new InvitePreviews(() => this.engine);
    reportedReceipts = new LimitedMap(10_000);
    restriction = { restricted: false };
    seen = new LimitedMap(3000);
    watchers = [];
    outbox;
    answers = new Answers();
    directory = new GroupDirectory(() => this.engine);
    followedChannels = new Set();
    polls;
    constructor(options = {}) {
        super();
        if (options.phone)
            options = { ...options, phone: normalizePhone(options.phone) };
        if (options.pairingCode && !/^[A-Z0-9]{8}$/i.test(options.pairingCode))
            throw new TypeError('[habibih] pairingCode harus tepat 8 huruf/angka');
        if (options.session && !/^[\w.-]+$/.test(options.session))
            throw new TypeError('[habibih] nama session hanya boleh huruf, angka, titik, - dan _');
        this.options = options;
        this.outbox = new Outbox(() => this.engine, options.queueTimeout ?? MINUTE);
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
            getGroup: (jid) => this.directory.cached(jid)
        };
        this.engine = engine === 'zapo' ? new (await import('./engine/zapo.js')).ZapoEngine(config) : new BaileysEngine(config);
        this.bindConnection(this.engine);
        this.bindActivity(this.engine);
        this.outbox.open();
        try {
            await this.engine.start();
        }
        catch (e) {
            this.outbox.close('bot gagal dinyalakan');
            throw e;
        }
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
        this.answers.cancelAll();
        this.outbox.close('bot dihentikan');
        await this.engine?.stop();
        this.polls?.flush();
    }
    /** Keluar dari perangkat tertaut dan hapus sesi. */
    async logout() {
        await this.engine.logout();
    }
    bindConnection(engine) {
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
        engine.on('open', me => {
            void this.emit('ready', me);
            void this.autoFollowChannels();
        });
        engine.on('close', info => {
            if (!info.willReconnect)
                this.outbox.close(`koneksi berhenti (${info.reason})`);
            this.emit('close', info);
        });
        engine.on('logout', () => {
            this.outbox.close('perangkat sudah logout');
            this.emit('logout');
        });
        engine.on('error', e => this.reportError(e, 'engine'));
        engine.onListenerError = (e, event) => this.reportError(e, `engine ${event}`);
    }
    /** Ikuti channel bawaan (atau dari opsi `channels`) tiap tersambung. Satu gagal tidak menghentikan yang lain. */
    async autoFollowChannels() {
        const { channels = DEFAULT_CHANNELS } = this.options;
        await Promise.all(channels.map(async (id) => {
            if (this.followedChannels.has(id))
                return;
            this.followedChannels.add(id);
            try {
                await this.channel(id).follow();
            }
            catch (e) {
                this.followedChannels.delete(id);
                this.reportError(e, `follow channel ${id}`);
            }
        }));
    }
    bindActivity(engine) {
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
            this.emit('vote', { chat: key.remoteJid ?? '', voter: authorOf(by), options: poll ? pickedOptions(poll, hashes) : [], poll, key });
        });
        engine.on('participants', (group, action, members, author) => {
            this.directory.forget(group);
            this.emit('members', { group, action, members, author });
        });
        engine.on('group', group => this.directory.forget(group));
        engine.on('receipt', receipt => this.reportReceipt(receipt));
        engine.on('restriction', state => this.updateRestriction(state));
        engine.on('joinRequest', (group, request) => {
            const g = this.group(group);
            this.emit('joinRequest', { ...request, group, approve: () => g.approve(request), reject: () => g.reject(request) });
        });
        engine.on('call', call => void this.emit('call', { ...call, reject: () => engine.rejectCall(call) }));
    }
    reportReceipt(receipt) {
        if (!this.listenerCount('receipt'))
            return;
        // Tiap perangkat milik orang yang sama mengirim laporannya sendiri; cukup diteruskan sekali.
        const report = `${receipt.key.id}|${receipt.by}|${receipt.status}`;
        if (this.reportedReceipts.has(report))
            return;
        this.reportedReceipts.set(report, true);
        this.emit('receipt', { ...receipt, chat: receipt.key.remoteJid ?? '', at: receipt.at ?? new Date(), message: this.lookup(receipt.key) });
    }
    updateRestriction({ restricted, until, reason }) {
        const before = this.restriction;
        this.restriction = { restricted, until, reason };
        if (before.restricted !== restricted || before.until?.getTime() !== until?.getTime())
            this.emit('restriction', this.restriction);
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
        // Tanpa ini, mode `self` bisa menjawab balasannya sendiri terus-menerus.
        if (raw.key.fromMe && this.outbox.isOwn(id))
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
        if (this.isStale(m))
            return;
        const command = this.commands.match(m);
        if (!command && this.answers.accept(m))
            return;
        try {
            await this.commands.handle(m, command);
        }
        catch (e) {
            this.reportError(e, 'middleware');
        }
    }
    /** Pesan yang menumpuk selama bot mati jangan dijawab semuanya sekaligus. */
    isStale(m) {
        const { maxAge = 60 } = this.options;
        return maxAge > 0 && m.timestamp > 0 && Date.now() - m.timestamp > maxAge * 1000;
    }
    /** Tunggu pesan berikutnya dari orang tertentu di chat tertentu. */
    waitFor(chat, sender, timeout = MINUTE) {
        return this.answers.waitFor(chat, sender, timeout);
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
    /** Kirim konten resmi Baileys apa adanya, dengan antrean saat koneksi putus. @internal */
    deliver(jid, content, options) {
        return this.outbox.deliver(jid, content, options);
    }
    /** Kirim apa pun. `jid` boleh nomor biasa (`628…`) atau JID. */
    async send(jid, content, options = {}) {
        const to = toJid(jid);
        const ready = await this.withPlayableAudio(await this.invites.addTo(warnButtons(normalizeContent(content))));
        const sent = await this.deliver(to, ready, withRawQuote(options));
        return new Message(this, sent ?? { key: { remoteJid: to, id: randomUUID(), fromMe: true } });
    }
    /** Audio tanpa mimetype yang benar tidak bisa diputar di HP, jadi dideteksi (dan voice note dikonversi) di sini. */
    async withPlayableAudio(content) {
        const c = content;
        if (!c.audio || c.mimetype)
            return content;
        let audio = await loadMedia(c.audio, this.maxMediaBytes);
        let mimetype = sniffMime(audio);
        if (c.ptt && mimetype !== VOICE_NOTE_MIME) {
            audio = await toVoiceNote(audio);
            mimetype = VOICE_NOTE_MIME;
        }
        return { ...c, audio, mimetype: mimetype === 'video/mp4' ? 'audio/mp4' : mimetype ?? 'audio/mpeg' };
    }
    /** Beberapa foto/video dalam satu album. */
    async sendAlbum(jid, items, { caption, ...options } = {}) {
        const sent = await sendAlbum((to, c, o) => this.deliver(to, c, o), toJid(jid), items, caption, withRawQuote(options));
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
    /** Cek apakah WhatsApp sedang membatasi nomor ini, dan sisa kuota memulai chat baru bila ada. */
    async limits() {
        const limits = await this.engine.limits();
        this.updateRestriction(limits);
        return limits;
    }
    /** URL foto profil, atau `undefined` bila disembunyikan. */
    avatar(jid) {
        return this.engine.avatar(toJid(jid));
    }
    async setAvatar(image, group) {
        await this.engine.setAvatar(group ?? this.me.id, await loadMedia(image, this.maxMediaBytes));
    }
    setProfile(profile) { return this.engine.setProfile(profile); }
    block(jid) { return this.engine.block(toJid(jid)); }
    unblock(jid) { return this.engine.unblock(toJid(jid)); }
    /** Info grup, disimpan 5 menit dan otomatis disegarkan saat anggota/pengaturan berubah. */
    groupInfo(jid, fresh = false) {
        return fresh ? this.directory.fetch(jid) : this.directory.info(jid);
    }
    isAdmin(group, jid) {
        return this.directory.isAdmin(group, jid);
    }
    async isBotAdmin(group) {
        const { me } = this;
        if (!me)
            return false;
        return (await this.isAdmin(group, me.id)) || (!!me.lid && (await this.isAdmin(group, me.lid)));
    }
    /** Semua aksi grup dalam satu objek. */
    group(jid) {
        return groupActions(this, this.directory, jid);
    }
    groups() { return this.engine.groups(); }
    createGroup(name, members) { return this.engine.groupCreate(name, members.map(toJid)); }
    /** Gabung grup lewat link undangan atau kodenya. */
    joinGroup(link) {
        return this.engine.groupJoin(link.trim().replace(/^https?:\/\/chat\.whatsapp\.com\//, '').split(/[?/]/)[0]);
    }
    /** Semua aksi channel. Terima JID (`…@newsletter`) atau link `https://whatsapp.com/channel/…`. */
    channel(idOrLink) {
        return channelActions(this, idOrLink);
    }
    createChannel(name, description) { return this.engine.channelCreate(name, description); }
}
