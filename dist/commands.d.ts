import { type FSWatcher } from 'node:fs';
import type { Client } from './client.js';
import type { Message } from './message.js';
export type CommandHandler = (m: Message, client: Client) => unknown;
export type CommandOptions = {
    description?: string;
    category?: string;
    /** Contoh pemakaian, dikirim bila argumen kurang. Mis. `'<teks>'`. */
    usage?: string;
    /** Jumlah minimal argumen. */
    minArgs?: number;
    /** Hanya owner. */
    owner?: boolean;
    /** Hanya di grup. */
    group?: boolean;
    /** Hanya di chat pribadi. */
    private?: boolean;
    /** Pemakai harus admin grup (owner bot selalu boleh). */
    admin?: boolean;
    /** Bot harus admin grup. */
    botAdmin?: boolean;
    /** Jeda antar pemakaian per orang, dalam detik. */
    cooldown?: number;
    /** Emoji reaksi selama command berjalan. */
    loading?: string;
    /** Sembunyikan dari menu. */
    hidden?: boolean;
};
export type Command = CommandOptions & {
    name: string | string[];
    run: CommandHandler;
};
export type Middleware = (m: Message, next: () => Promise<void>) => unknown;
export type Replies = {
    owner: string;
    group: string;
    private: string;
    admin: string;
    botAdmin: string;
    cooldown: (seconds: number) => string;
    usage: (example: string) => string;
    /** Media melebihi `maxMediaMB`. */
    tooLarge: (maxMB: number) => string;
    error: string;
};
export declare const defaultReplies: Replies;
export declare class CommandRouter {
    private readonly client;
    private readonly prefixes;
    private readonly replies;
    private readonly byName;
    private readonly middlewares;
    private readonly lastUse;
    private readonly fileCommands;
    constructor(client: Client, prefixes: string[] | RegExp, replies: Replies);
    add(command: Command): void;
    remove(command: Command): void;
    use(middleware: Middleware): void;
    /** Daftar command unik. */
    get list(): Command[];
    /** Isi prefix/command/args di pesan. Hasil: command yang cocok, kalau ada. */
    match(m: Message): Command | undefined;
    /** Jalankan middleware lalu command. */
    handle(m: Message, command: Command | undefined): Promise<void>;
    private denial;
    private execute;
    private loadFile;
    private unloadFile;
    /** Muat ulang file yang baru disimpan; file yang sudah dihapus dilepas command-nya. */
    private reloadFile;
    /** Muat semua file command di folder (termasuk subfolder). `watch: true` memuat ulang saat file disimpan. */
    loadDir(dir: string, { watch: live }?: {
        watch?: boolean | undefined;
    }): Promise<{
        loaded: number;
        watcher?: FSWatcher;
    }>;
    private watchDir;
}
