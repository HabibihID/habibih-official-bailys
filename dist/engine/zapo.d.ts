import type { AnyMessageContent, MiscMessageGenerationOptions, WAMessage, WAMessageKey } from 'baileys';
import type { WaClient } from 'zapo-js';
import { Engine, type AccountLimits, type CallInfo, type ChannelAction, type ChannelInfo, type EngineConfig, type GroupInfo, type Me, type ParticipantAction } from './types.js';
export declare class ZapoEngine extends Engine {
    private readonly config;
    readonly name = "zapo";
    raw: WaClient;
    private content;
    private store?;
    private stopping;
    private attempt;
    private rounds;
    private retryTimer?;
    private dropWatcher?;
    /** Status terakhir yang sudah diumumkan. */
    private online;
    /** Isi pesan yang sedang dikirim; zapo hanya mengembalikan ID-nya. */
    private readonly outgoing;
    constructor(config: EngineConfig);
    get me(): Me | undefined;
    get connected(): boolean;
    private get databaseFile();
    start(): Promise<void>;
    private openStore;
    private connect;
    private opened;
    private closed;
    private bindConnection;
    private bindMessages;
    private bindGroupsAndCalls;
    private bindReceiptsAndLimits;
    private reportReceipt;
    /** zapo belum menerjemahkan pemberitahuan ini, jadi isinya dibaca dari data mentah. */
    private reportRestriction;
    private release;
    private releaseAndForget;
    stop(): Promise<void>;
    logout(): Promise<void>;
    requestPairingCode(phone: string, custom?: string): Promise<string>;
    send(jid: string, content: AnyMessageContent, options?: MiscMessageGenerationOptions): Promise<WAMessage>;
    private toZapoOptions;
    private toQuote;
    private reactInChannel;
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
