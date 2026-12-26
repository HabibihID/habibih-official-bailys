# habibih-official-bailys

Library bot WhatsApp di atas [Baileys](https://github.com/WhiskeySockets/Baileys) 7.3, dengan tombol, command, dan plugin yang siap pakai. Mesinnya bisa diganti ke [zapo-js](https://zapo.to), dengan [beberapa perbedaan](#mesin-zapo).

- **Tombol**: balasan, link, salin, telepon, list, carousel, kartu promo, dengan gambar/video/dokumen di atasnya
- **Login**: QR atau pairing code (kodenya bisa pilih sendiri)
- **Command**: prefix, izin owner/admin, cooldown, middleware, folder plugin dengan hot reload
- **Pesan**: gambar, video, voice note, stiker, album, poll, lokasi, kontak, event, status pribadi dan status grup, edit, hapus, reaksi, terjadwal
- **Grup**: kick/add/promote, buka/tutup, persetujuan anggota, hidetag, sambutan, anti-link, anti-telepon, anti-hapus
- **Log terminal**: ASCII art saat menyala, status koneksi lengkap, command, dan error
- **Channel**: info, kirim teks/gambar/video, ikuti, ubah profil
- **Koneksi**: sambung ulang otomatis, pesan ditahan saat putus lalu dikirim setelah pulih, error di command tidak mematikan bot

> Proyek komunitas, tidak berafiliasi dengan WhatsApp maupun tim Baileys. Memakai library tidak resmi berisiko nomor diblokir. Pakai nomor khusus bot dan jangan dipakai untuk spam.

## Pasang

Butuh Node.js 20.19 ke atas (22.16+ disarankan). `ffmpeg` hanya perlu untuk stiker video dan konversi audio.

```bash
npm install https://github.com/HabibihID/habibih-official-bailys/archive/refs/heads/main.tar.gz
```

Setelah paketnya terbit di npm, cukup `npm install habibih-official-bailys`.

## Mulai

```js
import { Client } from 'habibih-official-bailys'

const client = new Client({
  owner: '6281234567890',
  phone: '6289876543210' // hapus baris ini untuk login pakai QR
})

client.command('ping', m => m.reply('Pong!'))

client.command('menu', m => m.reply({
  text: 'Pilih menu',
  buttons: [{ text: 'Ping', id: '.ping' }, { text: 'Tentang', id: '.about' }]
}))

client.on('ready', me => console.log('Aktif:', me.id))
await client.start()
```

CommonJS juga bisa: `const { Client } = require('habibih-official-bailys')`.

## Bot siap jalan

```bash
git clone https://github.com/HabibihID/habibih-official-bailys.git
cd habibih-official-bailys/examples/bot
npm install
npm start
```

Isi dulu `config.js`: nomor owner, dan `phone` kalau mau login pakai pairing code. Lalu kirim `.menu` ke nomor bot, atau ketik di chat diri sendiri (`self: true` di `config.js`).

## Tombol

Tombol yang `id`-nya berupa command (`.ping`) langsung menjalankan command itu saat diklik.

```js
// Balasan cepat (maks. 10)
m.reply({ text: 'Lanjut?', footer: 'kaki', buttons: ['Ya', 'Tidak'] })

// Link, salin, telepon, dengan gambar
m.reply({
  image: './promo.jpg', title: 'Promo', text: 'Diskon 20%',
  buttons: [
    { text: 'Buka web', url: 'https://contoh.id' },
    { text: 'Salin kode', copy: 'HEMAT20' },
    { text: 'Telepon', call: '+6281234567890' }
  ]
})

// List
m.reply({
  text: 'Daftar menu', buttonText: 'Buka',
  sections: [{ title: 'Umum', rows: [{ title: 'Ping', id: '.ping', description: 'Cek bot' }] }]
})

// Carousel (tiap kartu wajib punya image atau video)
m.reply({
  text: 'Katalog',
  cards: [
    { image: './a.jpg', body: 'Produk A', buttons: [{ text: 'Beli', id: 'beli-a' }] },
    { image: './b.jpg', body: 'Produk B', buttons: [{ text: 'Beli', id: 'beli-b' }] }
  ]
})
```

Tombol yang berisiko tidak tampil memunculkan peringatan di terminal.

Membaca klik: `m.text` berisi `id`, `m.label` berisi teks tombolnya, `m.response` data lengkapnya.

**Yang perlu diketahui**

- Jangan campur tombol balasan dengan tombol link/salin/telepon dalam satu pesan. WhatsApp Web menolak menampilkannya.
- Tombol aksi (link/salin/telepon) maksimal 3 supaya tampil di semua perangkat.
- Tampilan tombol ditentukan WhatsApp dan bisa berubah sewaktu-waktu. Sediakan juga jalan lewat teks untuk fitur penting.

## Sudah punya bot Baileys?

Ganti import-nya saja. Semua export dan fungsi Baileys tetap ada, dan format tombol lama (`buttons`, `templateButtons`, `interactiveButtons`, `interactiveMessage`, `sections`) otomatis diubah ke bentuk yang sekarang tampil.

```diff
- import makeWASocket, { useMultiFileAuthState } from 'baileys'
+ import makeWASocket, { useMultiFileAuthState } from 'habibih-official-bailys'
```

## Kirim pesan

`client.send(tujuan, konten, opsi)` menerima nomor biasa atau JID. `m.reply()` mengutip, `m.send()` tidak. Media boleh berupa path, URL, Buffer, atau stream.

```js
await client.send('6281234567890', 'Halo')
await client.send(jid, { image: 'https://contoh.id/a.jpg', caption: 'Foto' })
await client.send(jid, { audio: './lagu.mp3', ptt: true })            // voice note
await client.send(jid, { video: './v.mp4', viewOnce: true })
await client.send(jid, { document: './a.pdf', fileName: 'a.pdf', mimetype: 'application/pdf' })
await client.send(jid, { poll: { name: 'Makan?', options: ['Nasi', 'Mie'], multiple: false } })
await client.send(jid, { location: { latitude: -6.2, longitude: 106.8 } })
await client.send(jid, { contact: { name: 'Budi', phone: '6281234567890' } })
await client.send(jid, { text: 'Hai @6281234567890', mentions: true })
await client.send(jid, 'Nanti', { scheduledTimestamp: new Date(Date.now() + 3_600_000) })
await client.sendAlbum(jid, [{ image: './1.jpg' }, { image: './2.jpg' }], { caption: 'Album' })
await client.sendSticker(jid, './foto.jpg', { pack: 'Pack', author: 'Aku' })
await client.sendStatus('Status baru', ['6281234567890'])

// Status grup: teks, gambar, video, atau audio
await client.sendGroupStatus(grup, { image: './foto.jpg', caption: 'Pengumuman' })
await client.sendGroupStatus(grup, { video: './video.mp4', caption: 'Dokumentasi' })
await client.sendGroupStatus(grup, 'Teks saja', { backgroundColor: '#075E54' })

const sent = await m.reply('Memproses…')
await sent.edit('Selesai')
await sent.react('✅')
await sent.pin()                       // sent.unpin() untuk melepas
await sent.delete()
```

`sent.edit()` pada gambar, video, atau dokumen mengganti caption-nya. WhatsApp hanya menerima edit sampai sekitar 15 menit setelah pesan dikirim.

**Link undangan grup** otomatis tampil dengan nama dan foto grup. Fotonya bisa kosong bila bot bukan anggota grup itu. Matikan untuk satu pesan: `{ text, linkPreview: null }`. Pratinjau untuk link lain di Baileys butuh `npm install link-preview-js@4`; zapo membuatnya sendiri.

Konten asli Baileys juga diterima.

**Batas ukuran:** unduhan (`m.download()`), stiker, dan audio paling besar `maxMediaMB` (default 100). File yang lebih besar ditolak dengan `error.code === 'MEDIA_TOO_LARGE'`, dan di dalam command otomatis dibalas "File terlalu besar". Untuk satu unduhan saja: `m.download({ maxMB: 20 })`. Cek dulu lewat `m.fileSize` (byte).

**Poll:** suara datang lewat event `vote` dengan nama pilihannya, juga untuk poll yang dibuat sebelum bot dinyalakan ulang (1000 poll terakhir).

## Command

```js
client.command(['stiker', 's'], { description: 'Buat stiker', cooldown: 5, loading: '⏳' }, async (m, client) => {
  await client.sendSticker(m.chat, await m.download(), { pack: 'Bot' })
})
```

| Opsi | Arti |
|---|---|
| `owner`, `admin`, `botAdmin` | Siapa yang boleh / syarat bot jadi admin |
| `group`, `private` | Tempat command boleh dipakai |
| `minArgs`, `usage` | Argumen minimal dan contoh yang dikirim bila kurang |
| `cooldown` | Jeda per orang (detik) |
| `loading` | Emoji reaksi selama command berjalan |
| `description`, `category`, `hidden` | Untuk menu |

**File plugin**, satu file satu command atau array:

```js
// plugins/halo.js
export default { name: 'halo', description: 'Sapa', run: m => m.reply(`Halo ${m.name}`) }
```
```js
await client.loadCommands('./plugins', { watch: true }) // dimuat ulang saat disimpan
```

**Tanya jawab**

```js
const jawab = await m.ask({ text: 'Yakin?', buttons: ['Ya', 'Tidak'] }, { timeout: 30_000 })
if (jawab?.text === 'Ya') { /* … */ }
```

**Middleware**, berjalan untuk tiap pesan: `client.use(async (m, next) => { if (!banned.has(m.sender)) await next() })`

### Isi `m`

`text` `type` `args` `query` `command` `prefix` `chat` `sender` `phone` `name` `isGroup` `isMedia` `fileSize` `mimetype` `mentions` `targets` `quoted` `label` `response` `fromMe` `timestamp` `raw`

`reply()` `send()` `react()` `edit()` `delete()` `forward()` `pin()` `unpin()` `download()` `ask()` `read()` `typing()` `recording()`

`m.phone` bisa `null`: WhatsApp kadang hanya memberi LID (nomor disembunyikan). Pakai `m.sender` sebagai kunci database, mention, dan kick.

## Grup

```js
const g = client.group(m.chat)
await g.kick(m.targets)   // add, promote, demote sama caranya
await g.close()           // open, lock, unlock
await g.setName('Baru')   // setDescription, setAvatar, setDisappearing
await g.link()            // revokeLink, leave, info
await g.hideTag('Kumpul!')
```

**Persetujuan anggota** (bot harus admin):

```js
await g.setApproval(true)              // anggota baru harus disetujui
const daftar = await g.requests()      // [{ jid, phone, at, method }]
await g.approve(daftar)                // semua, atau g.approve(jid)
await g.reject(daftar[0])

client.on('joinRequest', async r => {  // aturannya kamu yang tentukan
  if (r.phone?.startsWith('62')) await r.approve()
})
```

## Channel

```js
const ch = client.channel('https://whatsapp.com/channel/KODE') // atau '1203…@newsletter'
const info = await ch.info()           // { id, name, description, followers, link, role, verified }
await ch.send({ image: './promo.jpg', caption: 'Promo' })      // bot harus owner/admin channel
await ch.send({ video: './v.mp4', caption: 'Video' })
await ch.follow()                      // unfollow, mute, unmute
await ch.setName('Nama baru')          // setDescription, setAvatar
await client.createChannel('Channelku', 'Deskripsi')
```

## Plugin bawaan

```js
import { antiLink, welcome, antiCall, antiDelete, consoleLog } from 'habibih-official-bailys/plugins'

client.plugin(
  antiLink({ kick: false, allow: ['youtube.com'], enabled: grup => aktif.has(grup) }),
  welcome({ join: (who, g) => ({ text: `Selamat datang di ${g.name}`, mentions: [who] }) }),
  antiCall({ block: false }),
  antiDelete()
)
```

### Log terminal

```js
client.plugin(consoleLog({ title: 'Bot Habibih', timeZone: 'Asia/Jakarta' }))
```

Menampilkan ASCII art saat bot menyala, status koneksi lengkap (login, putus, percobaan menyambung, pulih, logout, berhenti beserta alasannya), command, dan pesan. Pasang sebelum `client.start()`.

| Opsi | Isi |
|---|---|
| `art` | `'robot'` (default), `'tengkorak'`, `'roket'`, path gambar seperti `'./logo.png'`, teks ASCII sendiri, atau `false` |
| `show` | `'all'` (default), `'command'`, atau `'connection'`. Error selalu tampil |
| `showText` | `false` menyembunyikan isi pesan |
| `title`, `timeZone` | Nama bot dan zona waktu jam |
| `color` | Paksa warna nyala/mati, mis. `true` untuk pm2 |

Nomor HP disamarkan. Untuk membuat log sendiri, pakai event `command`: `{ message, name, ms, status, reason, error }`.

## Event

| Event | Isi |
|---|---|
| `qr`, `code` | QR mentah / pairing code. `qrToDataURL(qr)` untuk ditampilkan di web |
| `ready`, `close`, `logout` | Status koneksi |
| `message` | Pesan baru |
| `reaction`, `edit`, `delete`, `vote` | Reaksi, edit, hapus, suara poll |
| `command` | Command selesai: `ok`, `denied`, atau `error`, dengan lama prosesnya |
| `receipt` | Pesan bot `delivered`, `read`, `played`, atau `failed` |
| `restriction` | Nomor mulai atau berhenti dibatasi WhatsApp |
| `members` | Anggota masuk/keluar/naik/turun |
| `joinRequest` | Permintaan masuk grup, dengan `approve()` dan `reject()` |
| `call` | Telepon masuk, tolak dengan `call.reject()` |
| `error` | Error dari command, plugin, atau koneksi |

**Status pesan**

```js
client.on('receipt', ({ status, by, at, chat, key, message, code }) => {
  if (status === 'read') console.log(`${by} membaca: ${message?.text}`)
  if (status === 'failed') console.log(`Ditolak WhatsApp, kode ${code}`)
})
```

- `delivered` bisa terlewat: kadang WhatsApp langsung melapor `read`. Orang yang mematikan centang biru tidak pernah melapor `read`.
- `message` hanya terisi bila bot masih mengingat pesannya.
- Di zapo, pesan yang ditolak langsung membuat `client.send()` gagal, bukan lewat `failed`.

**Batas akun**

```js
const { restricted, until, reason, newChats } = await client.limits()
if (restricted) console.log('Jangan mulai chat baru sampai', until)
if (newChats) console.log(`Kuota chat baru: ${newChats.used}/${newChats.total}`)
```

Yang dibatasi hanya memulai chat baru; chat yang sudah ada tetap jalan. `newChats` kosong bila WhatsApp tidak memberi kuota untuk nomor itu.

## Opsi `Client`

`session` `sessionsDir` `engine` `phone` `pairingCode` `printLogin` `maxLoginRounds` `proxy` `queueTimeout` `maxMediaMB` `owner` `prefix` `self` `maxAge` `autoRead` `replies` `logger` `engineOptions`

Saat koneksi putus, pesan ditahan sampai `queueTimeout` (default 60 detik) sebelum dianggap gagal.

Banyak nomor sekaligus: buat beberapa `Client` dengan `session` berbeda. Pakai nomor sendiri sebagai bot: `self: true`. Command yang kamu ketik dari nomor itu dijawab di chat mana pun, termasuk chat diri sendiri, dan balasan bot tidak diproses lagi sehingga tidak loop.

## Mesin zapo

```bash
npm install zapo-js @zapo-js/store-sqlite better-sqlite3
```
```js
new Client({ engine: 'zapo' })
```

Yang berbeda di zapo:

- Sesinya terpisah, jadi perlu login ulang saat berganti mesin.
- Beberapa konten langka Baileys (produk, jawaban native flow) belum didukung dan memberi error yang jelas.

Objek asli mesin ada di `client.engine.raw`.

## Masalah umum

- **`Koneksi putus (loggedOut)`**: perangkat dikeluarkan dari HP. Jalankan ulang lalu login lagi.
- **`connectionReplaced`**: sesi yang sama dijalankan di dua tempat.
- **`ffmpeg belum terpasang`**: `pkg install ffmpeg` (Termux) atau `apt install ffmpeg`.
- **Selalu `timedOut` di server yang memakai proxy**: isi opsi `proxy: 'http://user:pass@host:8080'` (atau `socks5h://…`). Server yang tersambung langsung tidak memerlukannya.
- **Bot berhenti saat terminal ditutup**: `npm i -g pm2 && pm2 start index.js --name bot`.

## Pengembangan

Perubahan tiap versi ada di [CHANGELOG.md](CHANGELOG.md).

`npm install && npm test`. Folder `dist` ikut disimpan di repo supaya bisa dipasang langsung dari GitHub; jalankan `npm run build` sebelum commit. Tes berjalan ke server WhatsApp tiruan (`@zapo-js/fake-server`), tanpa nomor asli.

## Lisensi

MIT. Dibangun di atas [Baileys](https://github.com/WhiskeySockets/Baileys) (MIT, WhiskeySockets) dan, bila dipakai, [zapo-js](https://github.com/vinikjkkj/zapo) (MIT, vinikjkkj).
