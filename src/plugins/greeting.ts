import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Client } from '../client.js'
import { ARTS } from './art.js'
import type { Painter } from './terminal.js'

const BRIGHTNESS = ' .:-=+*#%@'
const IMAGE_COLUMNS = 44
const [MIN_ROWS, MAX_ROWS] = [4, 28]
/** Huruf terminal kira-kira dua kali lebih tinggi daripada lebarnya. */
const CHAR_ASPECT = 0.48

const imageToAscii = async (file: string): Promise<string> => {
	const { default: sharp } = await import('sharp')
	const { height = 1, width = 1 } = await sharp(file).metadata()
	const rows = Math.min(MAX_ROWS, Math.max(MIN_ROWS, Math.round((height / width) * IMAGE_COLUMNS * CHAR_ASPECT)))
	const pixels = await sharp(file).flatten({ background: '#000' }).resize(IMAGE_COLUMNS, rows, { fit: 'fill' }).greyscale().normalise().raw().toBuffer()
	const toChar = (gray: number) => BRIGHTNESS[Math.round((gray / 255) * (BRIGHTNESS.length - 1))]
	return Array.from({ length: rows }, (_, y) => [...pixels.subarray(y * IMAGE_COLUMNS, (y + 1) * IMAGE_COLUMNS)].map(toChar).join('').trimEnd()).join('\n')
}

/** Nama bawaan, path gambar, atau teks ASCII langsung. */
const loadArt = async (art: string): Promise<string> => {
	if (Object.hasOwn(ARTS, art)) return ARTS[art as keyof typeof ARTS]
	const isFile = !art.includes('\n') && existsSync(art)
	return isFile ? imageToAscii(art) : art
}

const versionOf = (manifest: string): string => {
	try {
		return createRequire(import.meta.url)(manifest).version
	} catch {
		return ''
	}
}

export const composeGreeting = async (client: Client, painter: Painter, title: string, art: string | false): Promise<string[]> => {
	const { dim, bold, gradient } = painter
	// Gambar yang rusak tidak boleh menghalangi bot menyala.
	const picture = art ? await loadArt(art).catch(() => '') : ''
	const engine = client.engine.name
	const facts = {
		Library: `habibih-official-bailys ${versionOf('../../package.json')}`,
		Mesin: `${engine} ${versionOf(engine === 'zapo' ? 'zapo-js/package.json' : 'baileys/package.json')}`,
		'Node.js': process.versions.node,
		Command: `${client.commands.list.length} siap dipakai`
	}
	return [
		'',
		...(picture ? gradient(picture.split('\n')).map(row => `  ${row}`) : []),
		'',
		`  ${bold(gradient([...title]).join(' '))}`,
		...Object.entries(facts).map(([name, value]) => `  ${dim(name.padEnd(9))} ${value}`),
		''
	]
}
