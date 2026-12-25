import config from '../config.js'

export default {
	name: 'ai',
	description: 'Tanya AI',
	category: 'Umum',
	minArgs: 1,
	usage: 'jelaskan fotosintesis',
	cooldown: 5,
	loading: '🤔',
	run: async m => {
		const { url, key, model } = config.ai
		if (!url || !key || !model) return m.reply('Fitur AI belum diatur. Isi AI_URL, AI_KEY, dan AI_MODEL.')
		m.typing().catch(() => {})
		const res = await fetch(`${url.replace(/\/$/, '')}/chat/completions`, {
			method: 'POST',
			headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
			body: JSON.stringify({ model, messages: [{ role: 'system', content: 'Jawab singkat dan jelas dalam bahasa penanya.' }, { role: 'user', content: m.query }] }),
			signal: AbortSignal.timeout(60_000)
		})
		if (!res.ok) throw new Error(`API AI menjawab ${res.status}: ${(await res.text()).slice(0, 300)}`)
		await m.reply((await res.json()).choices[0].message.content)
	}
}
