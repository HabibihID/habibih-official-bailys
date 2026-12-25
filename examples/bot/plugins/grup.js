import { tag } from 'habibih-official-bailys'
import { groupSettings, saveDb } from '../db.js'

const base = { category: 'Grup', group: true, admin: true, botAdmin: true }

/** Command yang bekerja pada anggota: lewat mention, balas pesan, atau nomor. */
const memberCommand = (name, action, description, done) => ({
	...base, name, description,
	run: async (m, client) => {
		const { targets } = m
		if (!targets.length) return m.reply(`Mention, balas pesan orangnya, atau tulis nomornya. Contoh: ${m.prefix}${m.command} 628xxxx`)
		const results = await client.group(m.chat)[action](targets)
		await m.reply({ text: results.map(r => `${tag(r.jid)} ${r.ok ? done : `gagal (${r.status})`}`).join('\n'), mentions: results.map(r => r.jid) })
	}
})
const toggle = (name, label) => ({
	...base, name, description: `${label} on/off`, botAdmin: name === 'antilink', minArgs: 1, usage: 'on | off',
	run: async m => {
		groupSettings(m.chat)[name] = m.args[0].toLowerCase() === 'on'
		saveDb()
		await m.reply(`${label} ${groupSettings(m.chat)[name] ? 'aktif' : 'mati'}.`)
	}
})

export default [
	memberCommand('kick', 'kick', 'Keluarkan anggota', 'dikeluarkan'),
	memberCommand('add', 'add', 'Tambah anggota lewat nomor', 'ditambahkan'),
	memberCommand('promote', 'promote', 'Jadikan admin', 'jadi admin'),
	memberCommand('demote', 'demote', 'Turunkan admin', 'bukan admin lagi'),
	{ ...base, name: 'buka', description: 'Semua anggota boleh chat', run: async (m, client) => { await client.group(m.chat).open(); await m.reply('Grup dibuka.') } },
	{ ...base, name: 'tutup', description: 'Hanya admin yang boleh chat', run: async (m, client) => { await client.group(m.chat).close(); await m.reply('Grup ditutup.') } },
	{ ...base, name: 'linkgrup', description: 'Ambil link undangan', run: async (m, client) => m.reply(await client.group(m.chat).link()) },
	{ ...base, name: 'hapus', description: 'Hapus pesan yang dibalas', run: m => m.quoted ? m.quoted.delete() : m.reply('Balas pesan yang mau dihapus.') },
	{ ...base, name: ['hidetag', 'h'], botAdmin: false, description: 'Mention semua anggota', cooldown: 10, minArgs: 1, run: (m, client) => client.group(m.chat).hideTag(m.query) },
	{
		...base, name: ['swgrup', 'swgc'], botAdmin: false, loading: '⏳', usage: '<teks>',
		description: 'Upload status grup (teks, gambar, video, audio)',
		run: async (m, client) => {
			const source = m.isMedia ? m : m.quoted?.isMedia ? m.quoted : null
			if (source && ['image', 'video', 'audio'].includes(source.type)) {
				const media = { [source.type]: await source.download(), mimetype: source.mimetype }
				if (source.type !== 'audio') media.caption = m.query || (source === m ? '' : source.text)
				await client.sendGroupStatus(m.chat, media)
			} else if (m.query || m.quoted?.text) await client.sendGroupStatus(m.chat, m.query || m.quoted.text, { backgroundColor: '#075E54' })
			else return m.reply(`Kirim atau balas gambar/video/audio dengan ${m.prefix}${m.command}, atau tulis ${m.prefix}${m.command} <teks>`)
			await m.reply('Status grup terkirim.')
		}
	},
	{
		name: 'infogrup', category: 'Grup', group: true, description: 'Info grup ini',
		run: async (m, client) => {
			const g = await client.groupInfo(m.chat)
			await m.reply(`*${g.name}*\nAnggota: ${g.participants.length}\nAdmin: ${g.participants.filter(p => p.admin).length}\n\n${g.desc ?? ''}`.trim())
		}
	},
	{
		name: 'poll', category: 'Grup', description: 'Buat polling', minArgs: 1, usage: 'Makan apa? | Nasi | Mie',
		run: m => {
			const [name, ...options] = m.query.split('|').map(s => s.trim()).filter(Boolean)
			return options.length < 2 ? m.reply(`Contoh: ${m.prefix}poll Makan apa? | Nasi | Mie`) : m.send({ poll: { name, options } })
		}
	},
	toggle('welcome', 'Sambutan'),
	toggle('antilink', 'Anti-link')
]
