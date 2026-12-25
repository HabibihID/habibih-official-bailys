import type { WAMessage } from 'baileys'
import { join } from 'node:path'
import { JsonDB } from './db.js'
import type { Message } from './message.js'

type StoredPoll = { chat: string; name: string; options: string[]; fromMe: boolean; participant?: string; at: number }
const MAX_POLLS = 1000

/** Ingatan poll di disk. Suara dari WhatsApp hanya berisi hash pilihan, jadi daftar pilihannya harus disimpan sendiri. */
export class PollStore {
	private readonly db: JsonDB<{ polls: Record<string, StoredPoll> }>

	constructor(dir: string) {
		this.db = new JsonDB(join(dir, 'polls.json'), { polls: {} })
	}
	remember(m: Message): void {
		const { polls } = this.db.data
		if (m.type !== 'poll' || polls[m.id]) return
		const poll: any = Object.values(m.content ?? {}).find((v: any) => v?.options)
		if (!poll) return
		polls[m.id] = {
			chat: m.chat, name: poll.name ?? '', options: poll.options.map((o: any) => o.optionName), fromMe: m.fromMe, at: Date.now(),
			...(m.key.participant ? { participant: m.key.participant } : {})
		}
		const ids = Object.keys(polls)
		for (const id of ids.slice(0, ids.length - MAX_POLLS)) delete polls[id]
		this.db.save()
	}
	/** Bangun ulang pesan poll dari catatan. */
	find(id: string): WAMessage | undefined {
		const p = this.db.data.polls[id]
		return p && ({
			key: { id, remoteJid: p.chat, fromMe: p.fromMe, ...(p.participant ? { participant: p.participant } : {}) },
			message: { pollCreationMessageV3: { name: p.name, options: p.options.map(optionName => ({ optionName })) } },
			messageTimestamp: Math.floor(p.at / 1000)
		} as WAMessage)
	}
	flush(): void {
		this.db.flush()
	}
}
