/** WhatsApp mengirim waktu dalam detik, kadang berupa teks. `0` berarti tidak ada. */
export const fromUnix = (seconds) => Number(seconds) > 0 ? new Date(Number(seconds) * 1000) : undefined;
export const toRestriction = (state) => {
    if (!state.active)
        return { restricted: false };
    const hasReason = state.type && state.type !== 'DEFAULT';
    return { restricted: true, until: state.until, ...(hasReason ? { reason: state.type } : {}) };
};
/** `undefined` bila WhatsApp tidak memberi kuota untuk nomor ini. */
export const toNewChatQuota = (quota) => {
    const total = Number(quota.total);
    if (!(total > 0))
        return undefined;
    return { total, used: Number(quota.used ?? 0), capped: quota.status === 'CAPPED', resetAt: quota.resetAt };
};
