import type { Client } from './client.js';
import { type FriendlyContent, type MediaInput } from './content.js';
import type { Engine, GroupInfo, JoinRequest, ParticipantResult } from './engine/types.js';
import type { SendOptions } from './message.js';
type Requester = string | JoinRequest;
/** Info grup yang disimpan sebentar supaya tidak bertanya ke WhatsApp di tiap pesan. */
export declare class GroupDirectory {
    private readonly getEngine;
    private readonly cache;
    private readonly pending;
    constructor(getEngine: () => Engine);
    cached(jid: string): GroupInfo | undefined;
    /** Permintaan bersamaan untuk grup yang sama digabung jadi satu. */
    fetch(jid: string): Promise<GroupInfo>;
    info(jid: string): Promise<GroupInfo>;
    forget(jid: string): void;
    isAdmin(group: string, jid: string): Promise<boolean>;
}
/** Semua aksi untuk satu grup. */
export declare const groupActions: (client: Client, directory: GroupDirectory, jid: string) => {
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
    hideTag: (content: FriendlyContent, options?: SendOptions) => Promise<import("./message.js").Message>;
};
export {};
