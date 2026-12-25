import config from '../config.js'

const commandsByCategory = client => {
	const groups = {}
	for (const c of client.commands.list) if (!c.hidden) (groups[c.category ?? 'Lainnya'] ??= []).push(c)
	return Object.entries(groups)
}
const nameOf = c => [c.name].flat()[0]

export default [
	{
		name: ['menu', 'help'],
		description: 'Daftar semua command',
		category: 'Umum',
		run: (m, client) => m.reply({
			title: config.botName,
			text: `Halo ${m.name}! Pilih command dari daftar di bawah.`,
			footer: `Prefix: ${config.prefix.join(' ')}`,
			buttonText: 'Buka menu',
			sections: commandsByCategory(client).map(([title, commands]) => ({
				title,
				rows: commands.map(c => ({ id: `${m.prefix}${nameOf(c)}`, title: `${m.prefix}${nameOf(c)}`, description: c.description }))
			}))
		})
	},
	{
		name: 'ping',
		description: 'Cek kecepatan bot',
		category: 'Umum',
		run: async m => {
			const start = performance.now()
			const sent = await m.reply('Pong!')
			await sent.edit(`Pong! ${Math.round(performance.now() - start)} ms`)
		}
	},
	{
		name: 'owner',
		description: 'Kontak owner bot',
		category: 'Umum',
		run: m => m.reply({ contact: config.owner.map(phone => ({ name: `Owner ${config.botName}`, phone })) })
	}
]
