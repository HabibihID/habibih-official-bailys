import type { AccountLimits, Restriction } from './types.js'

/** WhatsApp mengirim waktu dalam detik, kadang berupa teks. `0` berarti tidak ada. */
export const fromUnix = (seconds: string | number | null | undefined): Date | undefined =>
	Number(seconds) > 0 ? new Date(Number(seconds) * 1000) : undefined

export const toRestriction = (state: { active: boolean; until?: Date; type?: string | null }): Restriction => {
	if (!state.active) return { restricted: false }
	const hasReason = state.type && state.type !== 'DEFAULT'
	return { restricted: true, until: state.until, ...(hasReason ? { reason: state.type! } : {}) }
}

/** `undefined` bila WhatsApp tidak memberi kuota untuk nomor ini. */
export const toNewChatQuota = (quota: { total: unknown; used: unknown; status?: string | null; resetAt?: Date }): AccountLimits['newChats'] => {
	const total = Number(quota.total)
	if (!(total > 0)) return undefined
	return { total, used: Number(quota.used ?? 0), capped: quota.status === 'CAPPED', resetAt: quota.resetAt }
}
