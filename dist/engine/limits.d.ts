import type { AccountLimits, Restriction } from './types.js';
/** WhatsApp mengirim waktu dalam detik, kadang berupa teks. `0` berarti tidak ada. */
export declare const fromUnix: (seconds: string | number | null | undefined) => Date | undefined;
export declare const toRestriction: (state: {
    active: boolean;
    until?: Date;
    type?: string | null;
}) => Restriction;
/** `undefined` bila WhatsApp tidak memberi kuota untuk nomor ini. */
export declare const toNewChatQuota: (quota: {
    total: unknown;
    used: unknown;
    status?: string | null;
    resetAt?: Date;
}) => AccountLimits['newChats'];
