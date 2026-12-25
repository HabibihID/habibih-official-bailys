import type { Message } from './message.js';
export type PendingAnswer = {
    promise: Promise<Message | null>;
    cancel(): void;
};
/** Pertanyaan bot yang sedang menunggu jawaban seseorang di sebuah chat. */
export declare class Answers {
    private readonly waiting;
    /** Pertanyaan baru ke orang yang sama membatalkan pertanyaan sebelumnya. */
    waitFor(chat: string, sender: string, timeoutMs: number): PendingAnswer;
    /** Serahkan pesan ke pertanyaan yang menunggunya. Hasil `false` bila tidak ada. */
    accept(m: Message): boolean;
    cancelAll(): void;
}
