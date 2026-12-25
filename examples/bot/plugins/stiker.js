import { stickerToImage, toMp3 } from 'habibih-official-bailys'
import config from '../config.js'

const mediaType = m => (m.isMedia ? m.type : m.quoted?.type)

export default [
	{
		name: ['stiker', 's', 'sticker'],
		description: 'Gambar atau video pendek jadi stiker',
		category: 'Media',
		cooldown: 3,
		loading: '⏳',
		run: async (m, client) => {
			if (!['image', 'video', 'sticker'].includes(mediaType(m))) return m.reply(`Kirim atau balas gambar/video dengan ${m.prefix}stiker`)
			const [pack = config.sticker.pack, author = config.sticker.author] = m.query ? m.query.split('|').map(s => s.trim()) : []
			await client.sendSticker(m.chat, await m.download(), { pack, author, quoted: m })
		}
	},
	{
		name: 'toimg',
		description: 'Stiker jadi gambar',
		category: 'Media',
		loading: '⏳',
		run: async m => {
			if (mediaType(m) !== 'sticker') return m.reply(`Balas stiker dengan ${m.prefix}toimg`)
			await m.reply({ image: await stickerToImage(await m.download()) })
		}
	},
	{
		name: ['tomp3', 'tovn'],
		description: 'Ambil suara dari video/audio',
		category: 'Media',
		loading: '⏳',
		run: async m => {
			if (!['video', 'audio'].includes(mediaType(m))) return m.reply(`Balas video/audio dengan ${m.prefix}${m.command}`)
			const media = await m.download()
			await m.reply(m.command === 'tovn' ? { audio: media, ptt: true } : { audio: await toMp3(media) })
		}
	}
]
