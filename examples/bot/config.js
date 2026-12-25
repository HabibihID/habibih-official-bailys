// Ubah bagian ini saja, lalu jalankan: npm start
export default {
	botName: 'Bot Habibih',
	// Nomor owner, pakai kode negara, tanpa + dan spasi.
	owner: ['6281234567890'],
	// Isi nomor bot untuk login pakai pairing code. Kosongkan ('') untuk pakai QR.
	phone: '',
	// Opsional: kode sendiri, tepat 8 huruf/angka. Kosongkan untuk acak.
	pairingCode: '',
	// Kosongkan bila server tersambung langsung ke internet. Contoh: 'http://user:pass@host:8080'
	proxy: process.env.BOT_PROXY ?? '',
	// true: command yang kamu ketik dari nomor bot sendiri juga dijawab, di chat mana pun (termasuk chat diri sendiri).
	self: true,
	prefix: ['.', '!', '/', '#'],
	// Tampilan terminal. art: 'robot', 'tengkorak', 'roket', './gambar.png', atau false. show: 'all', 'command', atau 'connection'.
	log: { art: 'robot', show: 'all', timeZone: 'Asia/Jakarta' },
	sticker: { pack: 'Bot Habibih', author: 'habibih' },
	// Command .ai memakai API apa pun yang formatnya kompatibel dengan OpenAI. Isi lewat environment variable.
	ai: { url: process.env.AI_URL ?? '', key: process.env.AI_KEY ?? '', model: process.env.AI_MODEL ?? '' }
}
