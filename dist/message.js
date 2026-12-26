import { getContentType, getInteractiveResponse, isGroupStatusMessage, normalizeMessageContent } from 'baileys';
import { bareJid, isGroup, isPn, jidUser, MB, MediaTooLargeError, normalizePhone } from './util.js';
const [PIN, UNPIN] = [1, 2];
const MEDIA_TYPES = {
    imageMessage: 'image', videoMessage: 'video', ptvMessage: 'video', audioMessage: 'audio', documentMessage: 'document', stickerMessage: 'sticker'
};
const CAPTION_TYPES = ['imageMessage', 'videoMessage', 'documentMessage'];
const TEXT_TYPES = new Set(['conversation', 'extendedTextMessage']);
/** Satu pesan WhatsApp, masuk maupun keluar. Field asli selalu ada di `raw`. */
export class Message {
    client;
    raw;
    /** Isi pesan setelah bungkus view-once / ephemeral / caption dokumen dibuka. */
    content;
    /** `text`, `image`, `video`, `audio`, `document`, `sticker`, `button`, `list`, `poll`, atau nama tipe aslinya. */
    type;
    /** Teks / caption. Untuk klik tombol atau pilihan list, isinya ID yang dipilih. */
    text;
    /** Klik tombol / list / carousel, kalau pesan ini memang balasan tombol. */
    response;
    mentions;
    /** Diisi saat pesan ini memanggil command. */
    prefix = '';
    command = '';
    args = [];
    /** Semua teks setelah nama command, baris baru tetap utuh. */
    query = '';
    quotedCache;
    constructor(client, raw) {
        this.client = client;
        this.raw = raw;
        this.content = normalizeMessageContent(raw.message);
        const kind = getContentType(this.content) ?? 'unknown';
        this.response = getInteractiveResponse(this.content);
        const body = this.content?.[kind];
        this.type = this.response
            ? this.response.type === 'list' ? 'list' : 'button'
            : TEXT_TYPES.has(kind) ? 'text'
                : MEDIA_TYPES[kind] ?? (kind.startsWith('pollCreation') ? 'poll' : kind.replace(/Message(V\d)?$/, ''));
        this.text = this.response
            ? this.response.id || ('text' in this.response ? this.response.text : '') || ''
            : (typeof body === 'string' ? body : body?.text ?? body?.caption ?? body?.name ?? '');
        this.mentions = body?.contextInfo?.mentionedJid ?? [];
    }
    get key() { return this.raw.key; }
    get id() { return this.raw.key.id ?? ''; }
    /** JID chat tempat pesan ini berada (grup atau pribadi). */
    get chat() { return this.raw.key.remoteJid ?? ''; }
    get fromMe() { return !!this.raw.key.fromMe; }
    get isGroup() { return isGroup(this.chat); }
    get isStatus() { return this.chat === 'status@broadcast'; }
    /** Postingan status grup (atau reaksi/hapus untuk status grup), bukan chat biasa. */
    get isGroupStatus() { return isGroupStatusMessage(this.raw); }
    get isChannel() { return this.chat.endsWith('@newsletter'); }
    /** JID pengirim persis seperti dipakai WhatsApp di chat ini (bisa `@lid`). Aman untuk mention & kick. */
    get sender() {
        const { participant, fromMe, remoteJid } = this.raw.key;
        return bareJid(participant || (fromMe ? this.client.me?.id : remoteJid));
    }
    /** Nomor HP pengirim, atau `null` bila WhatsApp hanya memberi LID (nomor disembunyikan). */
    get phone() {
        const k = this.raw.key;
        const candidates = k.participant ? [k.participant, k.participantAlt] : k.fromMe ? [this.client.me?.id] : [k.remoteJid, k.remoteJidAlt];
        const pn = candidates.find(isPn);
        return pn ? jidUser(pn) : null;
    }
    get name() { return this.raw.pushName || this.phone || jidUser(this.sender); }
    get timestamp() { return Number(this.raw.messageTimestamp ?? 0) * 1000; }
    get isMedia() { return ['image', 'video', 'audio', 'document', 'sticker'].includes(this.type); }
    get mimetype() { return Object.values(this.content ?? {}).find((v) => v?.mimetype)?.mimetype ?? ''; }
    /** Ukuran media dalam byte menurut pengirim; 0 bila bukan media. Pesan yang dibalas: `m.quoted.fileSize`. */
    get fileSize() { return Number(Object.values(this.content ?? {}).find((v) => v?.fileLength)?.fileLength ?? 0); }
    get isViewOnce() {
        const m = this.raw.message;
        return !!(m?.viewOnceMessage || m?.viewOnceMessageV2 || m?.viewOnceMessageV2Extension || this.raw.key.isViewOnce);
    }
    /** Teks yang terlihat di tombol yang diklik. */
    get label() {
        const r = this.response;
        return !r ? this.text : 'title' in r ? r.title : r.text;
    }
    /** Pesan yang dibalas, atau `null`. */
    get quoted() {
        if (this.quotedCache !== undefined)
            return this.quotedCache;
        const ctx = Object.values(this.content ?? {}).map((v) => v?.contextInfo).find(c => c?.stanzaId);
        if (!ctx?.quotedMessage)
            return (this.quotedCache = null);
        const { me } = this.client;
        const author = bareJid(ctx.participant);
        return (this.quotedCache = new Message(this.client, {
            key: {
                remoteJid: ctx.remoteJid || this.chat, id: ctx.stanzaId, fromMe: !!me && (author === me.id || author === me.lid),
                ...(this.isGroup ? { participant: ctx.participant } : {})
            },
            message: ctx.quotedMessage
        }));
    }
    /** Orang yang dituju command: mention, pengirim pesan yang dibalas, atau nomor di argumen. */
    get targets() {
        if (this.mentions.length)
            return [...new Set(this.mentions)];
        if (this.quoted)
            return [this.quoted.sender];
        return this.args.flatMap(a => {
            try {
                return /^[+\d][\d\s()-]{6,}$/.test(a) ? [`${normalizePhone(a)}@s.whatsapp.net`] : [];
            }
            catch {
                return [];
            }
        });
    }
    get statusOptions() { return this.isGroupStatus ? { groupStatus: true } : {}; }
    /** Balas sambil mengutip pesan ini. Terima teks atau konten apa pun (tombol, gambar, list…). */
    reply(content, options = {}) {
        return this.client.send(this.chat, content, { quoted: this, ...options });
    }
    /** Kirim ke chat ini tanpa mengutip. */
    send(content, options) {
        return this.client.send(this.chat, content, options);
    }
    /** Beri reaksi emoji. String kosong menghapus reaksi. */
    async react(emoji) {
        await this.client.deliver(this.chat, { react: { text: emoji, key: this.key } }, this.statusOptions);
    }
    /** Hapus untuk semua orang. Pesan orang lain butuh bot jadi admin grup. */
    async delete() {
        await this.client.deliver(this.chat, { delete: this.key }, this.statusOptions);
    }
    /** Edit pesan milik bot sendiri. Untuk gambar, video, dan dokumen yang diganti adalah caption-nya. */
    async edit(text) {
        const content = this.isMedia ? { forward: this.withCaption(text) } : { text };
        await this.client.deliver(this.chat, { ...content, edit: this.key });
    }
    /** Media yang sama dengan caption baru, supaya filenya tidak perlu diunggah ulang. */
    withCaption(caption) {
        const kind = CAPTION_TYPES.find(k => this.content?.[k]);
        if (!kind)
            throw new TypeError(`[habibih] pesan ${this.type} tidak punya caption untuk diedit`);
        return { key: this.key, message: { [kind]: { ...this.content[kind], caption } } };
    }
    forward(jid) {
        return this.client.send(jid, { forward: this.raw });
    }
    async pin(seconds = 86400) {
        await this.client.deliver(this.chat, { pin: this.key, type: PIN, time: seconds });
    }
    async unpin() {
        await this.client.deliver(this.chat, { pin: this.key, type: UNPIN });
    }
    /** Unduh media pesan ini, atau media dari pesan yang dibalas. Ditolak bila melebihi `maxMediaMB`. */
    async download({ maxMB } = {}) {
        const source = this.isMedia ? this : this.quoted;
        if (!source?.isMedia)
            throw new Error('[habibih] pesan ini tidak berisi media');
        const maxBytes = maxMB === undefined ? this.client.maxMediaBytes : maxMB * MB;
        if (source.fileSize > maxBytes)
            throw new MediaTooLargeError(maxBytes);
        return this.client.engine.download(source.raw, maxBytes);
    }
    read() { return this.client.engine.read([this.key]); }
    typing() { return this.client.engine.presence('composing', this.chat); }
    recording() { return this.client.engine.presence('recording', this.chat); }
    /**
     * Kirim pertanyaan lalu tunggu jawaban orang yang sama di chat yang sama.
     * Tombol dan list juga bisa jadi pertanyaan. Hasil `null` bila waktu habis.
     */
    async ask(question, { timeout = 60_000 } = {}) {
        const answer = this.client.waitFor(this.chat, this.sender, timeout);
        try {
            await this.reply(question);
        }
        catch (e) {
            answer.cancel();
            throw e;
        }
        return answer.promise;
    }
}
