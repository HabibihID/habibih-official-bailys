import type { AnyMessageContent, MiscMessageGenerationOptions, WAMessage, WAMessageContent, WAMessageKey } from 'baileys';
import type { Agent } from 'node:http';
import { SafeEmitter, type ILogger } from '../util.js';
export type Me = {
    id: string;
    lid?: string;
    name?: string;
};
export type Participant = {
    id: string;
    lid?: string;
    pn?: string;
    admin: boolean;
    superadmin: boolean;
};
export type GroupInfo = {
    id: string;
    name: string;
    desc?: string;
    owner?: string;
    announce: boolean;
    locked: boolean;
    participants: Participant[];
    /** Metadata asli dari mesin yang dipakai. */
    raw: unknown;
};
export type GroupInvite = {
    id: string;
    name: string;
    /** Foto kecil grup (JPEG). Kosong bila grup tidak punya foto atau WhatsApp tidak mengizinkan bot melihatnya. */
    photo?: Buffer;
};
export type ParticipantAction = 'add' | 'remove' | 'promote' | 'demote';
export type ParticipantResult = {
    jid: string;
    ok: boolean;
    status: number;
};
export type JoinRequest = {
    /** Pakai ini untuk `approve()` / `reject()`. */
    jid: string;
    /** Nomor HP, bila WhatsApp memberikannya. */
    phone?: string;
    at?: Date;
    /** `invite_link`, `non_admin_add`, atau `linked_group_join`. */
    method?: string;
};
export type ChannelInfo = {
    id: string;
    name: string;
    description?: string;
    followers?: number;
    link?: string;
    /** Peran bot: `OWNER`, `ADMIN`, `SUBSCRIBER`, atau `GUEST`. */
    role?: string;
    verified: boolean;
    /** Data asli dari mesin yang dipakai. */
    raw: unknown;
};
export type ChannelAction = 'follow' | 'unfollow' | 'mute' | 'unmute';
export type CloseInfo = {
    reason: string;
    code?: number;
    willReconnect: boolean;
};
export type CallInfo = {
    id: string;
    from: string;
    phone?: string;
    isVideo: boolean;
    isGroup: boolean;
};
export type ReceiptStatus = 'delivered' | 'read' | 'played' | 'failed';
export type Receipt = {
    /** Pesan bot yang statusnya berubah. */
    key: WAMessageKey;
    /** Siapa yang menerima atau membaca. */
    by: string;
    status: ReceiptStatus;
    at?: Date;
    /** Kode penolakan dari WhatsApp, hanya untuk `failed`. */
    code?: string;
};
export type Restriction = {
    /** Nomor sedang dilarang memulai chat baru. Chat yang sudah ada tetap jalan. */
    restricted: boolean;
    until?: Date;
    /** Alasan asli dari WhatsApp, bila diberikan. */
    reason?: string;
};
export type AccountLimits = Restriction & {
    /** Kuota memulai chat baru. Kosong bila WhatsApp tidak memberikannya. */
    newChats?: {
        total: number;
        used: number;
        capped: boolean;
        resetAt?: Date;
    };
};
export type EngineEvents = {
    qr: [qr: string];
    /** Socket siap menerima permintaan pairing code. */
    pairable: [];
    connecting: [];
    open: [me: Me];
    close: [info: CloseInfo];
    logout: [];
    message: [msg: WAMessage];
    /** Pesan keluar milik bot sendiri (untuk cache). */
    sent: [msg: WAMessage];
    delete: [key: WAMessageKey, by: WAMessageKey];
    edit: [key: WAMessageKey, content: WAMessageContent];
    reaction: [target: WAMessageKey, emoji: string, by: WAMessageKey];
    vote: [poll: WAMessageKey, by: WAMessageKey, optionHashes: Uint8Array[]];
    participants: [group: string, action: ParticipantAction, participants: string[], author?: string];
    group: [group: string];
    call: [call: CallInfo];
    joinRequest: [group: string, request: JoinRequest];
    receipt: [receipt: Receipt];
    restriction: [state: Restriction];
    error: [error: unknown];
};
export type EngineConfig = {
    /** Folder khusus sesi ini. */
    dir: string;
    logger: ILogger;
    usePairingCode: boolean;
    /** Berapa kali QR / kode dibuat ulang sebelum menyerah. */
    maxLoginRounds: number;
    getMessage(key: WAMessageKey): WAMessage | undefined;
    getGroup(jid: string): GroupInfo | undefined;
    /** Batas media yang dimuat ke memori. */
    maxMediaBytes: number;
    /** Agent proxy untuk semua koneksi ke WhatsApp. */
    agent?: Agent;
    /** Diteruskan langsung ke makeWASocket / WaClient. */
    options?: Record<string, unknown>;
};
export declare abstract class Engine extends SafeEmitter<EngineEvents> {
    abstract readonly name: 'baileys' | 'zapo';
    /** Objek asli: socket Baileys atau WaClient zapo. */
    abstract readonly raw: any;
    abstract readonly me: Me | undefined;
    /** Siap mengirim saat ini juga. */
    abstract readonly connected: boolean;
    abstract start(): Promise<void>;
    abstract stop(): Promise<void>;
    abstract logout(): Promise<void>;
    abstract requestPairingCode(phone: string, custom?: string): Promise<string>;
    abstract send(jid: string, content: AnyMessageContent, options?: MiscMessageGenerationOptions): Promise<WAMessage | undefined>;
    abstract download(msg: WAMessage, maxBytes: number): Promise<Buffer>;
    abstract read(keys: WAMessageKey[]): Promise<void>;
    abstract presence(state: 'composing' | 'recording' | 'paused' | 'available' | 'unavailable', jid?: string): Promise<void>;
    abstract rejectCall(call: CallInfo): Promise<void>;
    abstract limits(): Promise<AccountLimits>;
    abstract exists(phone: string): Promise<string | null>;
    abstract avatar(jid: string): Promise<string | undefined>;
    abstract setAvatar(jid: string, image: Buffer): Promise<void>;
    abstract setProfile(profile: {
        name?: string;
        about?: string;
    }): Promise<void>;
    abstract block(jid: string): Promise<void>;
    abstract unblock(jid: string): Promise<void>;
    abstract groupInfo(jid: string): Promise<GroupInfo>;
    abstract groups(): Promise<GroupInfo[]>;
    abstract groupCreate(name: string, members: string[]): Promise<GroupInfo>;
    abstract groupMembers(jid: string, members: string[], action: ParticipantAction): Promise<ParticipantResult[]>;
    abstract groupUpdate(jid: string, change: {
        name?: string;
        desc?: string;
        announce?: boolean;
        locked?: boolean;
        ephemeral?: number;
        approval?: boolean;
    }): Promise<void>;
    abstract groupInviteCode(jid: string): Promise<string>;
    /** Matikan link lama dan buat kode baru. */
    abstract groupRevokeInvite(jid: string): Promise<string>;
    /** Info grup dari kode undangan, tanpa bergabung. */
    abstract groupInvite(code: string): Promise<GroupInvite>;
    abstract groupJoin(code: string): Promise<string>;
    abstract groupLeave(jid: string): Promise<void>;
    abstract groupRequests(jid: string): Promise<JoinRequest[]>;
    abstract groupRequestsUpdate(jid: string, members: string[], action: 'approve' | 'reject'): Promise<ParticipantResult[]>;
    abstract channelInfo(by: 'jid' | 'invite', key: string): Promise<ChannelInfo>;
    abstract channelCreate(name: string, description?: string): Promise<ChannelInfo>;
    abstract channelUpdate(jid: string, change: {
        name?: string;
        description?: string;
        picture?: Buffer;
    }): Promise<void>;
    abstract channelAction(jid: string, action: ChannelAction): Promise<void>;
}
