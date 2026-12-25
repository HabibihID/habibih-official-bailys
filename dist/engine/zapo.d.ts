import { type AnyMessageContent, type MiscMessageGenerationOptions, type WAMessage, type WAMessageKey } from 'baileys';
import type { WaClient } from 'zapo-js';
import { Engine, type CallInfo, type ChannelAction, type ChannelInfo, type EngineConfig, type GroupInfo, type Me, type ParticipantAction } from './types.js';
export declare class ZapoEngine extends Engine {
    private readonly config;
    readonly name = "zapo";
    raw: WaClient;
    private store?;
    private stopping;
    private attempt;
    private rounds;
    private timer?;
    private watcher?;
    /** Status terakhir yang sudah diumumkan. */
    private online;
    /** Isi pesan yang sedang dikirim; zapo hanya mengembalikan ID-nya. */
    private readonly outgoing;
    constructor(config: EngineConfig);
    get me(): Me | undefined;
    get connected(): boolean;
    start(): Promise<void>;
    private connect;
    private opened;
    private closed;
    private bind;
    private release;
    stop(): Promise<void>;
    logout(): Promise<void>;
    requestPairingCode(phone: string, custom?: string): Promise<string>;
    private load;
    /** Isi postingan status grup. Bungkusnya harus dibuat sendiri karena zapo belum punya tipe khusus. */
    private groupStatus;
    private readonly prepareMedia;
    /** Terjemahkan konten Baileys ke konten zapo. */
    private convert;
    send(jid: string, content: AnyMessageContent, options?: MiscMessageGenerationOptions): Promise<WAMessage>;
    download(msg: WAMessage, maxBytes: number): Promise<Buffer<ArrayBufferLike>>;
    read(keys: WAMessageKey[]): Promise<void>;
    presence(state: Parameters<Engine['presence']>[0], jid?: string): Promise<void>;
    rejectCall(call: CallInfo): Promise<void>;
    exists(phone: string): Promise<string | null>;
    avatar(jid: string): Promise<string | undefined>;
    setAvatar(jid: string, image: Buffer): Promise<void>;
    setProfile({ name, about }: {
        name?: string;
        about?: string;
    }): Promise<void>;
    block(jid: string, blocked: boolean): Promise<void>;
    groupInfo(jid: string): Promise<GroupInfo>;
    groups(): Promise<GroupInfo[]>;
    groupCreate(name: string, members: string[]): Promise<GroupInfo>;
    groupMembers(jid: string, members: string[], action: ParticipantAction): Promise<{
        jid: string;
        ok: boolean;
        status: number;
    }[]>;
    groupUpdate(jid: string, { name, desc, announce, locked, ephemeral, approval }: Parameters<Engine['groupUpdate']>[1]): Promise<void>;
    groupInviteCode(jid: string, revoke?: boolean): Promise<string>;
    groupJoin(code: string): Promise<string>;
    groupLeave(jid: string): Promise<void>;
    groupRequests(jid: string): Promise<{
        jid: string;
        phone: string | undefined;
        at: Date | undefined;
        method: string | undefined;
    }[]>;
    groupRequestsUpdate(jid: string, members: string[], action: 'approve' | 'reject'): Promise<{
        jid: string;
        ok: boolean;
        status: number;
    }[]>;
    channelInfo(by: 'jid' | 'invite', key: string): Promise<ChannelInfo>;
    channelCreate(name: string, description?: string): Promise<ChannelInfo>;
    channelUpdate(jid: string, change: Parameters<Engine['channelUpdate']>[1]): Promise<void>;
    channelAction(jid: string, action: ChannelAction): Promise<void>;
}
