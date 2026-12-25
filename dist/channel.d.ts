import type { Client } from './client.js';
import type { FriendlyContent, MediaInput } from './content.js';
import type { SendOptions } from './message.js';
/** Semua aksi untuk satu channel. */
export declare const channelActions: (client: Client, idOrLink: string) => {
    info: () => Promise<import("./engine/types.js").ChannelInfo>;
    /** Kirim ke channel. Bot harus owner atau admin channel. */
    send: (content: FriendlyContent, options?: SendOptions) => Promise<import("./message.js").Message>;
    follow: () => Promise<void>;
    unfollow: () => Promise<void>;
    mute: () => Promise<void>;
    unmute: () => Promise<void>;
    setName: (name: string) => Promise<void>;
    setDescription: (description: string) => Promise<void>;
    setAvatar: (image: MediaInput) => Promise<void>;
};
