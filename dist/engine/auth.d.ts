import { type AuthenticationState } from 'baileys';
export type AuthStore = {
    state: AuthenticationState;
    save(): Promise<void>;
    close(): void;
    clear(): Promise<void>;
};
/**
 * Simpan sesi di SQLite bawaan Node (tahan mati listrik), atau file JSON di Node lama.
 * Sesi yang sudah ada selalu dipakai lagi dengan format asalnya.
 */
export declare const openAuth: (dir: string) => Promise<AuthStore>;
