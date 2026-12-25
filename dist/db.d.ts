/**
 * Database JSON kecil. Ubah `db.data` langsung lalu panggil `save()`.
 * Penulisan digabung dan atomik, jadi file tidak rusak kalau proses mati di tengah jalan.
 */
export declare class JsonDB<T extends object> {
    private readonly file;
    private readonly delayMs;
    data: T;
    private timer?;
    constructor(file: string, defaults: T, delayMs?: number);
    save(): void;
    flush(): void;
}
