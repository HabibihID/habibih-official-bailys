import type { Client } from '../client.js';
import type { ARTS } from './art.js';
export type ConsoleLogOptions = {
    /** Gambar saat bot menyala: nama bawaan, teks ASCII sendiri, path gambar (otomatis diubah ke ASCII), atau `false`. */
    art?: keyof typeof ARTS | (string & {}) | false;
    /** Nama bot di layar awal. */
    title?: string;
    /** `all` semua pesan, `command` hanya command, `connection` hanya status koneksi. Error selalu tampil. */
    show?: 'all' | 'command' | 'connection';
    /** Tampilkan isi pesan biasa. `false` = hanya siapa dan di mana. */
    showText?: boolean;
    /** Zona waktu jam, mis. `Asia/Jakarta`. Default mengikuti server. */
    timeZone?: string;
    /** Paksa warna nyala/mati. Default otomatis. */
    color?: boolean;
    /** Tujuan tulisan. Default `console.log`. */
    write?: (line: string) => void;
};
/** Log terminal yang rapi: layar awal dengan ASCII art, status koneksi lengkap, command, dan pesan. */
export declare const consoleLog: ({ art, title, show, showText, timeZone, color, write }?: ConsoleLogOptions) => (client: Client) => void;
