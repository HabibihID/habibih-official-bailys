export declare const qrToTerminal: (qr: string) => Promise<string>;
/** QR → `data:image/png;base64,…` untuk ditampilkan di web. */
export declare const qrToDataURL: (qr: string) => Promise<string>;
export declare const qrToBuffer: (qr: string) => Promise<Buffer>;
