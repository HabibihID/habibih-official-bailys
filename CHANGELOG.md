# Catatan perubahan

## 1.4.1

- Hapus fitur auto-follow channel otomatis. Bot tidak lagi mengikuti channel apa pun dengan sendirinya; follow channel sepenuhnya diatur oleh script masing-masing lewat `client.channel(id).follow()`.

## 1.4.0

**Baru**

- Event `receipt`: pesan bot terkirim, dibaca, diputar, atau ditolak WhatsApp. Di grup dilaporkan per anggota.
- `client.limits()` dan event `restriction`: tahu kapan nomor dibatasi memulai chat baru, sampai kapan, dan sisa kuotanya.
- `sent.unpin()` untuk melepas pin.
- `sent.edit()` sekarang juga mengganti caption gambar, video, dan dokumen, tanpa mengunggah ulang filenya.
- Log terminal menampilkan saat nomor dibatasi dan saat pembatasannya dicabut.

**Diperbaiki**

- Link undangan grup sekarang dikirim dengan nama dan foto grup di kedua mesin. Sebelumnya hanya teks di Baileys, dan tanpa foto di zapo.
- zapo: `linkPreview: null` sekarang benar-benar mematikan pratinjau, dan pratinjau link ikut lewat `proxy`.

## 1.3.1

- Mode self di bot contoh (`self: true`), dan balasan bot tidak pernah diproses sebagai command.
- Pesan yang mengantre langsung gagal dengan alasan jelas bila bot gagal dinyalakan.
- Struktur kode dirapikan. Cara pakai tidak berubah.

## 1.3.0

- Plugin `consoleLog()`: layar awal ASCII art dan status koneksi lengkap.
- Event `command`: hasil dan lama tiap command.
- zapo memberi tahu saat jaringan putus dan pulih.

## 1.2.0

- `maxMediaMB`: media yang terlalu besar dihentikan sebelum memenuhi memori.
- Suara poll tetap terbaca setelah bot dinyalakan ulang.
- Persetujuan anggota grup: `requests()`, `approve()`, `reject()`, `setApproval()`, dan event `joinRequest`.
- `client.channel()` dan `client.createChannel()`.

## 1.1.0

- `client.sendGroupStatus()` untuk teks, gambar, video, dan audio.
- Pesan ditahan saat koneksi putus, lalu dikirim berurutan.
- Opsi `proxy` dan `queueTimeout`.
- Peringatan untuk susunan tombol yang tidak tampil di semua perangkat.

## 1.0.0

- Rilis pertama.
