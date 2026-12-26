import { type InteractiveResponse, type MiscMessageGenerationOptions, type WAMessage, type WAMessageContent, type WAMessageKey } from 'baileys';
import type { Client } from './client.js';
import type { FriendlyContent } from './content.js';
export type SendOptions = Omit<MiscMessageGenerationOptions, 'quoted'> & {
    quoted?: Message | WAMessage;
};
/** Satu pesan WhatsApp, masuk maupun keluar. Field asli selalu ada di `raw`. */
export declare class Message {
    readonly client: Client;
    readonly raw: WAMessage;
    /** Isi pesan setelah bungkus view-once / ephemeral / caption dokumen dibuka. */
    readonly content: WAMessageContent | undefined;
    /** `text`, `image`, `video`, `audio`, `document`, `sticker`, `button`, `list`, `poll`, atau nama tipe aslinya. */
    readonly type: string;
    /** Teks / caption. Untuk klik tombol atau pilihan list, isinya ID yang dipilih. */
    readonly text: string;
    /** Klik tombol / list / carousel, kalau pesan ini memang balasan tombol. */
    readonly response: InteractiveResponse | undefined;
    readonly mentions: string[];
    /** Diisi saat pesan ini memanggil command. */
    prefix: string;
    command: string;
    args: string[];
    /** Semua teks setelah nama command, baris baru tetap utuh. */
    query: string;
    private quotedCache?;
    constructor(client: Client, raw: WAMessage);
    get key(): WAMessageKey;
    get id(): string;
    /** JID chat tempat pesan ini berada (grup atau pribadi). */
    get chat(): string;
    get fromMe(): boolean;
    get isGroup(): boolean;
    get isStatus(): boolean;
    /** Postingan status grup (atau reaksi/hapus untuk status grup), bukan chat biasa. */
    get isGroupStatus(): boolean;
    get isChannel(): boolean;
    /** JID pengirim persis seperti dipakai WhatsApp di chat ini (bisa `@lid`). Aman untuk mention & kick. */
    get sender(): string;
    /** Nomor HP pengirim, atau `null` bila WhatsApp hanya memberi LID (nomor disembunyikan). */
    get phone(): string | null;
    get name(): string;
    get timestamp(): number;
    get isMedia(): boolean;
    get mimetype(): string;
    /** Ukuran media dalam byte menurut pengirim; 0 bila bukan media. Pesan yang dibalas: `m.quoted.fileSize`. */
    get fileSize(): number;
    get isViewOnce(): boolean;
    /** Teks yang terlihat di tombol yang diklik. */
    get label(): string;
    /** Pesan yang dibalas, atau `null`. */
    get quoted(): Message | null;
    /** Orang yang dituju command: mention, pengirim pesan yang dibalas, atau nomor di argumen. */
    get targets(): string[];
    private get statusOptions();
    /** Balas sambil mengutip pesan ini. Terima teks atau konten apa pun (tombol, gambar, list…). */
    reply(content: FriendlyContent, options?: SendOptions): Promise<Message>;
    /** Kirim ke chat ini tanpa mengutip. */
    send(content: FriendlyContent, options?: SendOptions): Promise<Message>;
    /** Beri reaksi emoji. String kosong menghapus reaksi. */
    react(emoji: string): Promise<void>;
    /** Hapus untuk semua orang. Pesan orang lain butuh bot jadi admin grup. */
    delete(): Promise<void>;
    /** Edit pesan milik bot sendiri. Untuk gambar, video, dan dokumen yang diganti adalah caption-nya. */
    edit(text: string): Promise<void>;
    /** Media yang sama dengan caption baru, supaya filenya tidak perlu diunggah ulang. */
    private withCaption;
    forward(jid: string): Promise<Message>;
    pin(seconds?: 86400 | 604800 | 2592000): Promise<void>;
    unpin(): Promise<void>;
    /** Unduh media pesan ini, atau media dari pesan yang dibalas. Ditolak bila melebihi `maxMediaMB`. */
    download({ maxMB }?: {
        maxMB?: number;
    }): Promise<Buffer>;
    read(): Promise<void>;
    typing(): Promise<void>;
    recording(): Promise<void>;
    /**
     * Kirim pertanyaan lalu tunggu jawaban orang yang sama di chat yang sama.
     * Tombol dan list juga bisa jadi pertanyaan. Hasil `null` bila waktu habis.
     */
    ask(question: FriendlyContent, { timeout }?: {
        timeout?: number | undefined;
    }): Promise<Message | null>;
}
