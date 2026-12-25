import { stripVTControlCharacters } from 'node:util'

type Rgb = readonly [red: number, green: number, blue: number]
export const COLOR = {
	pink: [237, 147, 177], purple: [175, 169, 236], blue: [133, 183, 235], teal: [93, 202, 165], green: [151, 196, 89],
	amber: [239, 159, 39], red: [240, 125, 125], gray: [135, 135, 135], white: [239, 239, 239]
} as const satisfies Record<string, Rgb>
const GRADIENT: Rgb[] = [COLOR.pink, COLOR.purple, COLOR.blue, COLOR.teal]

const gradientAt = (position: number): Rgb => {
	const scaled = position * (GRADIENT.length - 1)
	const i = Math.min(GRADIENT.length - 2, Math.floor(scaled))
	const [from, to] = [GRADIENT[i]!, GRADIENT[i + 1]!]
	const blend = (channel: 0 | 1 | 2) => Math.round(from[channel] + (to[channel] - from[channel]) * (scaled - i))
	return [blend(0), blend(1), blend(2)]
}

export type Painter = ReturnType<typeof createPainter>
export const createPainter = (colored: boolean) => {
	const paint = ([r, g, b]: Rgb, text: string) => (colored ? `\x1b[38;2;${r};${g};${b}m${text}\x1b[39m` : text)
	return {
		paint,
		dim: (text: string) => paint(COLOR.gray, text),
		bold: (text: string) => (colored ? `\x1b[1m${text}\x1b[22m` : text),
		/** Warnai tiap bagian dari merah muda sampai hijau toska. */
		gradient: (parts: string[]) => parts.map((part, i) => paint(gradientAt(parts.length > 1 ? i / (parts.length - 1) : 0), part))
	}
}
export const supportsColor = (): boolean => !process.env.NO_COLOR && (!!process.env.FORCE_COLOR || !!process.stdout.isTTY)

/** Teks dari orang lain bisa berisi kode terminal; buang supaya tidak mengacaukan layar. */
export const cleanText = (text: string, maxLength: number): string => {
	const chars = [...stripVTControlCharacters(text).replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim()]
	return chars.length > maxLength ? `${chars.slice(0, maxLength - 1).join('')}…` : chars.join('')
}
export const maskPhone = (phone: string): string => (phone.length > 8 ? `${phone.slice(0, 5)}••••${phone.slice(-3)}` : '••••')
export const formatDuration = (ms: number): string => {
	const [SECOND, MINUTE, HOUR] = [1000, 60_000, 3_600_000]
	if (ms < SECOND) return `${Math.round(ms)}ms`
	if (ms < MINUTE) return `${(ms / SECOND).toFixed(1).replace('.0', '')} detik`
	if (ms < HOUR) return `${Math.floor(ms / MINUTE)} menit ${Math.floor((ms % MINUTE) / SECOND)} detik`
	return `${Math.floor(ms / HOUR)} jam ${Math.floor((ms % HOUR) / MINUTE)} menit`
}
