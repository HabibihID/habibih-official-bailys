import { type AnyMessageContent, type MiscMessageGenerationOptions, type WAMessage, type WAMessageKey } from 'baileys';
import { type HabibihSocket } from '../socket.js';
import { Engine, type AccountLimits, type CallInfo, type ChannelAction, type ChannelInfo, type EngineConfig, type GroupInfo, type Me, type ParticipantAction } from './types.js';
export declare class BaileysEngine extends Engine {
    private readonly config;
    readonly name = "baileys";
    raw: HabibihSocket;
    private auth?;
    private rounds;
    private stopping;
    /** QR sempat muncul di koneksi ini, artinya yang gagal adalah login, bukan jaringan. */
    private loginOffered;
    constructor(config: EngineConfig);
    get me(): Me | undefined;
    private isMe;
    get connected(): boolean;
    /** Sudah benar-benar tertaut? `creds.me` juga terisi saat pairing code baru diminta, jadi tidak cukup. */
    private get paired();
    private forgetPendingPairing;
    private readonly reconnect;
    start(): Promise<void>;
    private bind;
    /** Laporan yang datang tepat setelah pengiriman tidak punya event sendiri; Baileys menempelkannya di pesan ini. */
    private recordSent;
    private reportRejection;
    private reportReceipt;
    private disconnect;
    private release;
    private releaseAndForget;
    stop(): Promise<void>;
    logout(): Promise<void>;
    requestPairingCode(phone: string, custom?: string): Promise<string>;
    send(jid: string, content: AnyMessageContent, options?: MiscMessageGenerationOptions): Promise<WAMessage | undefined>;
    download(msg: WAMessage, maxBytes: number): Promise<Buffer<ArrayBufferLike>>;
    read(keys: WAMessageKey[]): Promise<void>;
    presence(state: Parameters<Engine['presence']>[0], jid?: string): Promise<void>;
    rejectCall(call: CallInfo): Promise<void>;
    limits(): Promise<AccountLimits>;
    exists(phone: string): Promise<string | null>;
    avatar(jid: string): Promise<string | undefined>;
    setAvatar(jid: string, image: Buffer): Promise<void>;
    setProfile({ name, about }: {
        name?: string;
        about?: string;
    }): Promise<void>;
    block(jid: string): Promise<void>;
    unblock(jid: string): Promise<void>;
    groupInfo(jid: string): Promise<GroupInfo>;
    groups(): Promise<GroupInfo[]>;
    groupCreate(name: string, members: string[]): Promise<GroupInfo>;
    groupMembers(jid: string, members: string[], action: ParticipantAction): Promise<{
        jid: string;
        ok: boolean;
        status: number;
    }[]>;
    groupUpdate(jid: string, { name, desc, announce, locked, ephemeral, approval }: Parameters<Engine['groupUpdate']>[1]): Promise<void>;
    groupInviteCode(jid: string): Promise<string>;
    groupRevokeInvite(jid: string): Promise<string>;
    groupInvite(code: string): Promise<{
        id: string;
        name: string;
        photo: Buffer<ArrayBufferLike> | undefined;
    }>;
    groupJoin(code: string): Promise<string>;
    groupLeave(jid: string): Promise<void>;
    groupRequests(jid: string): Promise<{
        jid: string;
        phone: string | undefined;
        at: Date | undefined;
        method: string;
    }[]>;
    groupRequestsUpdate(jid: string, members: string[], action: 'approve' | 'reject'): Promise<{
        jid: string;
        ok: boolean;
        status: number;
    }[]>;
    channelInfo(by: 'jid' | 'invite', key: string): Promise<ChannelInfo>;
    channelCreate(name: string, description?: string): Promise<ChannelInfo>;
    channelUpdate(jid: string, { name, description, picture }: Parameters<Engine['channelUpdate']>[1]): Promise<void>;
    channelAction(jid: string, action: ChannelAction): Promise<void>;
}
