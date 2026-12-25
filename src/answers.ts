import type { Message } from './message.js'
import { bareJid } from './util.js'

export type PendingAnswer = { promise: Promise<Message | null>; cancel(): void }

/** Pertanyaan bot yang sedang menunggu jawaban seseorang di sebuah chat. */
export class Answers {
	private readonly waiting = new Map<string, (answer: Message | null) => void>()

	/** Pertanyaan baru ke orang yang sama membatalkan pertanyaan sebelumnya. */
	waitFor(chat: string, sender: string, timeoutMs: number): PendingAnswer {
		const key = `${chat}|${bareJid(sender)}`
		this.waiting.get(key)?.(null)
		let settle!: (answer: Message | null) => void
		const promise = new Promise<Message | null>(resolve => {
			const timer = setTimeout(() => settle(null), timeoutMs)
			settle = answer => {
				clearTimeout(timer)
				if (this.waiting.get(key) === settle) this.waiting.delete(key)
				resolve(answer)
			}
			this.waiting.set(key, settle)
		})
		return { promise, cancel: () => settle(null) }
	}
	/** Serahkan pesan ke pertanyaan yang menunggunya. Hasil `false` bila tidak ada. */
	accept(m: Message): boolean {
		const settle = this.waiting.get(`${m.chat}|${m.sender}`)
		settle?.(m)
		return !!settle
	}
	cancelAll(): void {
		for (const settle of [...this.waiting.values()]) settle(null)
	}
}
