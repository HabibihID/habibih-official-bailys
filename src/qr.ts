const loadQrcode = async () => (await import('qrcode')).default
const IMAGE = { margin: 2, width: 512 }

export const qrToTerminal = async (qr: string): Promise<string> => (await loadQrcode()).toString(qr, { type: 'terminal', small: true })
/** QR → `data:image/png;base64,…` untuk ditampilkan di web. */
export const qrToDataURL = async (qr: string): Promise<string> => (await loadQrcode()).toDataURL(qr, IMAGE)
export const qrToBuffer = async (qr: string): Promise<Buffer> => (await loadQrcode()).toBuffer(qr, IMAGE)
