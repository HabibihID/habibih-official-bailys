import { type AnyMessageContent, type MiscMessageGenerationOptions, type WAMessage, type WAMessageKey } from 'baileys';
import { type AlbumItem } from './album.js';
import { CommandRouter, type Command, type CommandHandler, type CommandOptions, type Middleware, type Replies } from './commands.js';
import { type FriendlyContent, type MediaInput } from './content.js';
import type { CallInfo, ChannelInfo, CloseInfo, Engine, GroupInfo, JoinRequest, Me, ParticipantAction, ParticipantResult } from './engine/types.js';
import { Message, type SendOptions } from './message.js';
import { type StickerOptions } from './sticker.js';
import { SafeEmitter, type ILogger } from './util.js';
export type ClientOptions = {
    /** Nama sesi. Tiap nomor WhatsApp pakai nama berbeda. Default `main`. */
    session?: string;
    /** Folder induk penyimpanan sesi. Default `./sessions`. */
    sessionsDir?: string;
    /** Mesin koneksi. Default `baileys`. */
    engine?: 'baileys' | 'zapo';
    /** Isi nomor (dengan kode negara) untuk login lewat pairing code. Kosongkan untuk QR. */
    phone?: string;
    /** Pairing code pilihan sendiri, tepat 8 huruf/angka. */
    pairingCode?: string;
    /** Cetak QR / pairing code di terminal. Default `true`. */
    printLogin?: boolean;
    /** Berapa kali QR / kode dibuat ulang sebelum berhenti. Default 5. */
    maxLoginRounds?: number;
    /** Nomor owner. */
    owner?: string | string[];
    /** Default `['.', '!', '/', '#']`. String kosong berarti tanpa prefix. */
    prefix?: string | string[] | RegExp;
    /** Proses juga pesan yang diketik dari nomor bot sendiri. Default `false`. */
    self?: boolean;
    /** Abaikan command di pesan yang lebih tua dari ini (detik) saat bot baru nyala. Default 60, 0 = jangan abaikan. */
    maxAge?: number;
    /** Tandai pesan masuk sebagai dibaca. */
    autoRead?: boolean;
    /** Ganti kalimat bawaan (khusus admin, cooldown, dll). `error: ''` mematikan balasan error. */
    replies?: Partial<Replies>;
    /** Batas media yang dimuat ke memori, dalam MB. File lebih besar ditolak. Default 100. */
    maxMediaMB?: number;
    /** Alamat proxy, mis. `http://user:pass@host:8080` atau `socks5h://host:1080`. Kosongkan bila server tersambung langsung. */
    proxy?: string;
    /** Berapa lama pesan ditahan saat koneksi putus sebelum dianggap gagal (ms). Default 60000, 0 = langsung gagal. */
    queueTimeout?: number;
    /** Logger pino untuk log internal. Default senyap. */
    logger?: ILogger;
    /** Opsi tambahan yang diteruskan ke `makeWASocket` atau `WaClient`. */
    engineOptions?: Record<string, unknown>;
};
export type ClientEvents = {
    /** String QR mentah. Ubah ke gambar dengan `qrToDataURL(qr)`. */
    qr: [qr: string];
    /** Pairing code, format `ABCD-1234`. */
    code: [code: string];
    connecting: [];
    /** Tersambung dan siap. */
    ready: [me: Me];
    close: [info: CloseInfo];
    /** Perangkat dikeluarkan dari HP. Sesi sudah dibersihkan; panggil `start()` untuk login ulang. */
    logout: [];
    message: [m: Message];
    reaction: [event: {
        chat: string;
        sender: string;
        emoji: string;
        key: WAMessageKey;
        message?: Message;
    }];
    /** `message` berisi pesan asli bila bot sempat melihatnya. */
    delete: [event: {
        chat: string;
        sender: string;
        key: WAMessageKey;
        message?: Message;
    }];
    /** `message` pesan sebelum diedit, `edited` isi barunya. */
    edit: [event: {
        chat: string;
        key: WAMessageKey;
        message?: Message;
        edited: Message;
    }];
    /** `options` kosong berarti pilihannya dibatalkan. */
    vote: [event: {
        chat: string;
        voter: string;
        options: string[];
        poll?: Message;
        key: WAMessageKey;
    }];
    members: [event: {
        group: string;
        action: ParticipantAction;
        members: string[];
        author?: string;
    }];
    call: [call: CallInfo & {
        reject(): Promise<void>;
    }];
    /** Ada yang minta masuk grup. Bot harus admin. */
    joinRequest: [request: JoinRequest & {
        group: string;
        approve(): Promise<ParticipantResult[]>;
        reject(): Promise<ParticipantResult[]>;
    }];
    /** Command selesai: berhasil, ditolak (izin, cooldown, argumen), atau gagal. */
    command: [result: {
        message: Message;
        name: string;
        ms: number;
        status: 'ok' | 'denied' | 'error';
        reason?: string;
        error?: unknown;
    }];
    error: [error: unknown, where: string];
};
type Waiter = {
    promise: Promise<Message | null>;
    cancel(): void;
};
type Requester = string | JoinRequest;
export declare class Client extends SafeEmitter<ClientEvents> {
    /** Mesin yang dipakai. `client.engine.raw` = socket Baileys / WaClient asli. */
    engine: Engine;
    readonly commands: CommandRouter;
    private readonly options;
    private readonly owners;
    private readonly seen;
    private readonly groupCache;
    private readonly groupPending;
    private readonly waiters;
    private readonly watchers;
    /** Pengiriman yang menunggu koneksi, urut sesuai datangnya. */
    private readonly queue;
    /** Pengiriman susulan per chat, dijalankan satu per satu supaya urutannya tetap. */
    private readonly replays;
    private sendCount;
    private polls?;
    private queueTimer?;
    /** Alasan koneksi berhenti untuk seterusnya, bila ada. */
    private halted?;
    constructor(options?: ClientOptions);
    /** @internal */
    get maxMediaBytes(): number;
    get me(): Me | undefined;
    /** @internal */
    reportError(error: unknown, where: string): void;
    protected onListenerError(error: unknown, event: string): void;
    /** Mulai koneksi. Selesai begitu proses login berjalan; tunggu event `ready` atau `waitReady()`. */
    start(): Promise<this>;
    /** Tunggu sampai tersambung. Gagal bila koneksi berhenti untuk seterusnya. */
    waitReady(): Promise<Me>;
    /** Putuskan tanpa logout. Sesi tetap tersimpan. */
    stop(): Promise<void>;
    /** Keluar dari perangkat tertaut dan hapus sesi. */
    logout(): Promise<void>;
    private bind;
    private lookup;
    private receive;
    /** Tunggu pesan berikutnya dari orang tertentu di chat tertentu. */
    waitFor(chat: string, sender: string, timeout?: number): Waiter;
    command(command: Command): this;
    command(name: string | string[], run: CommandHandler): this;
    command(name: string | string[], options: CommandOptions, run: CommandHandler): this;
    /** Pasang middleware `(m, next) => …` atau plugin `(client) => void`. */
    use(middleware: Middleware): this;
    /** Pasang plugin bawaan / buatan sendiri. */
    plugin(...plugins: ((client: Client) => unknown)[]): this;
    /** Muat semua command dari folder. */
    loadCommands(dir: string, options?: {
        watch?: boolean;
    }): Promise<number>;
    isOwner(m: Message): boolean;
    private halt;
    /** Selesai begitu koneksi siap, sesuai urutan pengiriman. Hasil `true` berarti sempat menunggu. */
    private whenConnected;
    private drain;
    private replay;
    /**
     * Kirim konten resmi Baileys lewat mesin. Saat koneksi putus, pesan ditahan lalu dikirim setelah pulih.
     * ID pesan tetap sama di tiap percobaan supaya penerima tidak melihat pesan ganda.
     * @internal
     */
    deliver(jid: string, content: AnyMessageContent, options?: MiscMessageGenerationOptions): Promise<WAMessage | undefined>;
    /** Kirim apa pun. `jid` boleh nomor biasa (`628…`) atau JID. */
    send(jid: string, content: FriendlyContent, options?: SendOptions): Promise<Message>;
    /** Audio tanpa mimetype yang benar tidak bisa diputar di HP, jadi dideteksi (dan voice note dikonversi) di sini. */
    private prepare;
    /** Beberapa foto/video dalam satu album. */
    sendAlbum(jid: string, items: AlbumItem[], { caption, ...options }?: SendOptions & {
        caption?: string;
    }): Promise<Message[]>;
    /** Gambar / GIF / video pendek → stiker, lengkap dengan nama pack dan author. */
    sendSticker(jid: string, media: MediaInput, { pack, author, emojis, crop, ...options }?: SendOptions & StickerOptions): Promise<Message>;
    /** Posting status/story ke daftar kontak yang boleh melihat. */
    sendStatus(content: FriendlyContent, viewers: string[], options?: SendOptions): Promise<Message>;
    /** Posting status/story di grup. Terima teks, gambar, video, atau audio; tampil di lingkaran status grup, bukan di chat. */
    sendGroupStatus(group: string, content: FriendlyContent, options?: SendOptions): Promise<Message>;
    /** Cek nomor terdaftar di WhatsApp. Hasil JID atau `null`. */
    exists(phone: string): Promise<string | null>;
    /** URL foto profil, atau `undefined` bila disembunyikan. */
    avatar(jid: string): Promise<string | undefined>;
    setAvatar(image: MediaInput, group?: string): Promise<void>;
    setProfile(profile: {
        name?: string;
        about?: string;
    }): Promise<void>;
    block(jid: string): Promise<void>;
    unblock(jid: string): Promise<void>;
    private freshGroup;
    /** Info grup, disimpan 5 menit dan otomatis disegarkan saat anggota/pengaturan berubah. */
    groupInfo(jid: string, fresh?: boolean): Promise<GroupInfo>;
    isAdmin(group: string, jid: string): Promise<boolean>;
    isBotAdmin(group: string): Promise<boolean>;
    /** Semua aksi grup dalam satu objek. */
    group(jid: string): {
        info: (fresh?: boolean) => Promise<GroupInfo>;
        add: (who: string | string[]) => Promise<ParticipantResult[]>;
        kick: (who: string | string[]) => Promise<ParticipantResult[]>;
        promote: (who: string | string[]) => Promise<ParticipantResult[]>;
        demote: (who: string | string[]) => Promise<ParticipantResult[]>;
        /** Semua anggota boleh kirim pesan. */
        open: () => Promise<void>;
        /** Hanya admin yang boleh kirim pesan. */
        close: () => Promise<void>;
        /** Hanya admin yang boleh ubah info grup. */
        lock: () => Promise<void>;
        unlock: () => Promise<void>;
        setName: (name: string) => Promise<void>;
        setDescription: (desc: string) => Promise<void>;
        setAvatar: (image: MediaInput) => Promise<void>;
        /** Pesan sementara, dalam detik. 0 = mati. */
        setDisappearing: (seconds: number) => Promise<void>;
        link: () => Promise<string>;
        revokeLink: () => Promise<string>;
        /** Anggota baru harus disetujui admin (`true`) atau bebas masuk (`false`). */
        setApproval: (on: boolean) => Promise<void>;
        /** Daftar orang yang menunggu persetujuan. */
        requests: () => Promise<JoinRequest[]>;
        /** Terima permintaan: satu JID, beberapa JID, atau hasil `requests()`. */
        approve: (who: Requester | readonly Requester[]) => Promise<ParticipantResult[]>;
        reject: (who: Requester | readonly Requester[]) => Promise<ParticipantResult[]>;
        leave: () => Promise<void>;
        /** Mention semua anggota tanpa menampilkan daftar nama. */
        hideTag: (content: FriendlyContent, options?: SendOptions) => Promise<Message>;
    };
    groups(): Promise<GroupInfo[]>;
    createGroup(name: string, members: string[]): Promise<GroupInfo>;
    /** Semua aksi channel. Terima JID (`…@newsletter`) atau link `https://whatsapp.com/channel/…`. */
    channel(idOrLink: string): {
        info: () => Promise<ChannelInfo>;
        /** Kirim ke channel. Bot harus owner atau admin channel. */
        send: (content: FriendlyContent, options?: SendOptions) => Promise<Message>;
        follow: () => Promise<void>;
        unfollow: () => Promise<void>;
        mute: () => Promise<void>;
        unmute: () => Promise<void>;
        setName: (name: string) => Promise<void>;
        setDescription: (description: string) => Promise<void>;
        setAvatar: (image: MediaInput) => Promise<void>;
    };
    createChannel(name: string, description?: string): Promise<ChannelInfo>;
    /** Gabung lewat link undangan atau kodenya. */
    joinGroup(link: string): Promise<string>;
}
/** QR → `data:image/png;base64,…` untuk ditampilkan di web. */
export declare const qrToDataURL: (qr: string) => Promise<string>;
export declare const qrToBuffer: (qr: string) => Promise<Buffer>;
export {};
