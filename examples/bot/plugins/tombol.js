// Contoh semua jenis tombol. Tombol dengan id berupa command (".ping") langsung menjalankan command itu.
export default [
	{
		name: 'tombol',
		description: 'Contoh tombol balasan',
		category: 'Contoh tombol',
		run: m => m.reply({ text: 'Mau apa?', footer: 'Tombol balasan', buttons: [{ text: 'Cek ping', id: '.ping' }, { text: 'Buka menu', id: '.menu' }] })
	},
	{
		name: 'tombollink',
		description: 'Contoh tombol link, telepon, dan salin',
		category: 'Contoh tombol',
		run: m => m.reply({ text: 'Tombol aksi', buttons: [{ text: 'Buka Google', url: 'https://google.com' }, { text: 'Salin kode', copy: 'HABIBIH-2026' }] })
	},
	{
		name: 'carousel',
		description: 'Contoh kartu geser. Balas sebuah gambar.',
		category: 'Contoh tombol',
		run: async m => {
			if (!m.quoted?.isMedia && m.type !== 'image') return m.reply(`Kirim atau balas gambar dengan ${m.prefix}carousel`)
			const image = await m.download()
			await m.reply({ text: 'Geser kartunya', cards: [1, 2, 3].map(n => ({ image, title: `Kartu ${n}`, body: `Isi kartu ke-${n}`, buttons: [{ text: `Pilih ${n}`, id: `kartu-${n}` }] })) })
		}
	},
	{
		name: 'kuis',
		description: 'Contoh tanya jawab dengan tombol',
		category: 'Contoh tombol',
		run: async m => {
			const answer = await m.ask({ text: 'Ibu kota Jawa Barat?', buttons: ['Bandung', 'Semarang', 'Serang'] }, { timeout: 30_000 })
			if (!answer) return m.reply('Waktu habis!')
			await answer.reply(answer.label.trim().toLowerCase() === 'bandung' ? 'Benar!' : 'Salah, jawabannya Bandung.')
		}
	}
]
