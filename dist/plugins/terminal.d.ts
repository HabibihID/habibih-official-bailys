type Rgb = readonly [red: number, green: number, blue: number];
export declare const COLOR: {
    readonly pink: readonly [237, 147, 177];
    readonly purple: readonly [175, 169, 236];
    readonly blue: readonly [133, 183, 235];
    readonly teal: readonly [93, 202, 165];
    readonly green: readonly [151, 196, 89];
    readonly amber: readonly [239, 159, 39];
    readonly red: readonly [240, 125, 125];
    readonly gray: readonly [135, 135, 135];
    readonly white: readonly [239, 239, 239];
};
export type Painter = ReturnType<typeof createPainter>;
export declare const createPainter: (colored: boolean) => {
    paint: ([r, g, b]: Rgb, text: string) => string;
    dim: (text: string) => string;
    bold: (text: string) => string;
    /** Warnai tiap bagian dari merah muda sampai hijau toska. */
    gradient: (parts: string[]) => string[];
};
export declare const supportsColor: () => boolean;
/** Teks dari orang lain bisa berisi kode terminal; buang supaya tidak mengacaukan layar. */
export declare const cleanText: (text: string, maxLength: number) => string;
export declare const maskPhone: (phone: string) => string;
export declare const formatDuration: (ms: number) => string;
export {};
