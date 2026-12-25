import type { AnyMessageContent, NativeFlowButton, WAMediaUpload } from 'baileys';
import { Readable } from 'node:stream';
/** Media boleh berupa Buffer, stream, path file, URL http(s), atau `{ url }`. */
export type MediaInput = Buffer | Uint8Array | Readable | string | {
    url: string | URL;
} | {
    stream: Readable;
};
export type ListRowInput = {
    id?: string;
    rowId?: string;
    title: string;
    description?: string;
    header?: string;
};
export type ListSectionInput = {
    title?: string;
    highlightLabel?: string;
    rows: ListRowInput[];
};
/** Semua bentuk tombol yang diterima, termasuk format lama dari berbagai fork Baileys. */
export type ButtonInput = string | {
    text: string;
    id?: string;
} | {
    text: string;
    url: string;
} | {
    text: string;
    copy: string;
} | {
    text: string;
    call: string;
} | {
    text: string;
    sections: ListSectionInput[];
} | NativeFlowButton | {
    buttonId: string;
    buttonText?: {
        displayText?: string;
    };
    nativeFlowInfo?: {
        name: string;
        paramsJson?: string;
    };
} | {
    quickReplyButton: {
        displayText: string;
        id: string;
    };
} | {
    urlButton: {
        displayText: string;
        url: string;
    };
} | {
    callButton: {
        displayText: string;
        phoneNumber: string;
    };
};
export type CardInput = {
    image?: MediaInput;
    video?: MediaInput;
    title?: string;
    text?: string;
    body?: string;
    caption?: string;
    footer?: string;
    buttons: ButtonInput[];
};
type Base = {
    mentions?: string[] | true;
    mentionAll?: boolean;
    contextInfo?: object;
    viewOnce?: boolean;
};
type Header = {
    title?: string;
    subtitle?: string;
    image?: MediaInput;
    video?: MediaInput;
    document?: MediaInput;
    mimetype?: string;
    fileName?: string;
};
type Body = {
    text?: string;
    body?: string;
    caption?: string;
    footer?: string;
};
export type ButtonsContent = Base & Header & Body & {
    buttons: ButtonInput[];
    /** Kartu promo dengan kode yang bisa disalin. */
    offer?: {
        text: string;
        code?: string;
        url?: string;
        expires?: Date | number;
    };
};
export type ListContent = Base & Body & {
    title?: string;
    buttonText?: string;
    sections: ListSectionInput[];
};
export type CarouselContent = Base & Body & {
    cards: CardInput[];
};
export type PollContent = Base & {
    poll: {
        name: string;
        options?: string[];
        values?: string[];
        multiple?: boolean;
        selectableCount?: number;
    };
};
export type LocationContent = Base & {
    location: {
        latitude: number;
        longitude: number;
        name?: string;
        address?: string;
    };
};
export type ContactContent = Base & {
    contact: {
        name: string;
        phone: string;
        org?: string;
    } | {
        name: string;
        phone: string;
        org?: string;
    }[];
};
export type MediaContent = Base & {
    caption?: string;
    mimetype?: string;
    fileName?: string;
    gifPlayback?: boolean;
    ptv?: boolean;
    ptt?: boolean;
    seconds?: number;
    jpegThumbnail?: string;
    isAnimated?: boolean;
} & ({
    image: MediaInput;
} | {
    video: MediaInput;
} | {
    audio: MediaInput;
} | {
    document: MediaInput;
} | {
    sticker: MediaInput;
});
export type FriendlyContent = string | AnyMessageContent | ButtonsContent | ListContent | CarouselContent | PollContent | LocationContent | ContactContent | MediaContent | (Base & {
    text: string;
});
export declare const toMedia: (input: MediaInput) => WAMediaUpload;
/** Ubah satu tombol (format apa pun) ke bentuk resmi Baileys. */
export declare const toButton: (input: ButtonInput) => NativeFlowButton;
/** Masalah tombol yang membuat pesan tidak tampil di sebagian perangkat, atau `undefined`. */
export declare const buttonProblem: (content: AnyMessageContent) => string | undefined;
/** Tulis peringatan di terminal, sekali untuk tiap jenis masalah. */
export declare const warnButtons: (content: AnyMessageContent) => AnyMessageContent;
/**
 * Ubah konten gaya santai / gaya fork lama menjadi konten resmi Baileys.
 * Konten yang sudah resmi diteruskan apa adanya.
 */
export declare const normalizeContent: (input: FriendlyContent) => AnyMessageContent;
export {};
