import type { AnyMessageContent, MiscMessageGenerationOptions, WAMessage, WAMessageKey } from 'baileys';
import { type AlbumItem } from './album.js';
import { type PendingAnswer } from './answers.js';
import { CommandRouter, type Command, type CommandHandler, type CommandOptions, type Middleware, type Replies } from './commands.js';
import { type FriendlyContent, type MediaInput } from './content.js';
import type { AccountLimits, CallInfo, ChannelInfo, CloseInfo, Engine, GroupInfo, JoinRequest, Me, ParticipantAction, ParticipantResult, Receipt, Restriction } from './engine/types.js';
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
    /** Proses juga command yang diketik dari nomor bot sendiri, termasuk di chat diri sendiri. Balasan bot tetap diabaikan. Default `false`. */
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
    /** Saluran WhatsApp yang otomatis diikuti saat bot tersambung. Default lima saluran bawaan; isi `[]` untuk mematikan. */
    channels?: string[];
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
    /**
     * Pesan bot sampai (`delivered`), dibaca (`read`), diputar (`played`), atau ditolak WhatsApp (`failed`).
     * Di grup datang sekali untuk tiap anggota.
     */
    receipt: [event: Omit<Receipt, 'at'> & {
        chat: string;
        at: Date;
        message?: Message;
    }];
    /** WhatsApp mulai atau berhenti membatasi nomor ini untuk memulai chat baru. */
    restriction: [state: Restriction];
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
export declare class Client extends SafeEmitter<ClientEvents> {
    /** Mesin yang dipakai. `client.engine.raw` = socket Baileys / WaClient asli. */
    engine: Engine;
    readonly commands: CommandRouter;
    private readonly options;
    private readonly owners;
    private readonly invites;
    private readonly reportedReceipts;
    private restriction;
    private readonly seen;
    private readonly watchers;
    private readonly outbox;
    private readonly answers;
    private readonly directory;
    private readonly followedChannels;
    private polls?;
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
    private bindConnection;
    /** Ikuti channel bawaan (atau dari opsi `channels`) tiap tersambung. Satu gagal tidak menghentikan yang lain. */
    private autoFollowChannels;
    private bindActivity;
    private reportReceipt;
    private updateRestriction;
    private lookup;
    private receive;
    /** Pesan yang menumpuk selama bot mati jangan dijawab semuanya sekaligus. */
    private isStale;
    /** Tunggu pesan berikutnya dari orang tertentu di chat tertentu. */
    waitFor(chat: string, sender: string, timeout?: number): PendingAnswer;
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
    /** Kirim konten resmi Baileys apa adanya, dengan antrean saat koneksi putus. @internal */
    deliver(jid: string, content: AnyMessageContent, options?: MiscMessageGenerationOptions): Promise<WAMessage | undefined>;
    /** Kirim apa pun. `jid` boleh nomor biasa (`628…`) atau JID. */
    send(jid: string, content: FriendlyContent, options?: SendOptions): Promise<Message>;
    /** Audio tanpa mimetype yang benar tidak bisa diputar di HP, jadi dideteksi (dan voice note dikonversi) di sini. */
    private withPlayableAudio;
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
    /** Cek apakah WhatsApp sedang membatasi nomor ini, dan sisa kuota memulai chat baru bila ada. */
    limits(): Promise<AccountLimits>;
    /** URL foto profil, atau `undefined` bila disembunyikan. */
    avatar(jid: string): Promise<string | undefined>;
    setAvatar(image: MediaInput, group?: string): Promise<void>;
    setProfile(profile: {
        name?: string;
        about?: string;
    }): Promise<void>;
    block(jid: string): Promise<void>;
    unblock(jid: string): Promise<void>;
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
        open: () => Promise<void>;
        close: () => Promise<void>;
        lock: () => Promise<void>;
        unlock: () => Promise<void>;
        setName: (name: string) => Promise<void>;
        setDescription: (desc: string) => Promise<void>;
        setAvatar: (image: MediaInput) => Promise<void>;
        setDisappearing: (seconds: number) => Promise<void>;
        link: () => Promise<string>;
        revokeLink: () => Promise<string>;
        setApproval: (on: boolean) => Promise<void>;
        requests: () => Promise<JoinRequest[]>;
        approve: (who: (string | JoinRequest) | readonly (string | JoinRequest)[]) => Promise<ParticipantResult[]>;
        reject: (who: (string | JoinRequest) | readonly (string | JoinRequest)[]) => Promise<ParticipantResult[]>;
        leave: () => Promise<void>;
        hideTag: (content: FriendlyContent, options?: SendOptions) => Promise<Message>;
    };
    groups(): Promise<GroupInfo[]>;
    createGroup(name: string, members: string[]): Promise<GroupInfo>;
    /** Gabung grup lewat link undangan atau kodenya. */
    joinGroup(link: string): Promise<string>;
    /** Semua aksi channel. Terima JID (`…@newsletter`) atau link `https://whatsapp.com/channel/…`. */
    channel(idOrLink: string): {
        info: () => Promise<ChannelInfo>;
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
}
