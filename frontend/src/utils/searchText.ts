/** A text folded for a search, each of its characters traced to the source. */
interface Folded {
	/** The text as it is compared. */
	text: string
	/** The text it was folded from: the caller's, composed. */
	source: string
	/** Where in `source` each character of `text` comes from. */
	at: number[]
}

/**
 * `searchText` with the places, for an excerpt: a run of spaces becomes one
 * and a few letters grow in lower case («İ» is two), so a place in the folded
 * text is not the same place in the source. Folded a character at a time,
 * which is slow for every answer of a section on every key typed.
 */
function fold(raw: string): Folded {
	const source = raw.normalize('NFC')
	let text = ''
	const at: number[] = []
	let place = 0
	for (const char of source) {
		const space = /\s/.test(char)
		if (!space || (text && !text.endsWith(' '))) {
			const folded = space ? ' ' : char.toLowerCase().replace(/ё/g, 'е')
			text += folded
			for (let i = 0; i < folded.length; i++) at.push(place)
		}
		place += char.length
	}
	return { text: text.trimEnd(), source, at }
}

/**
 * A text as a search compares it: case, «ё» and «е», runs of spaces and line
 * breaks make no difference. Composed first: pasted from a Mac, «ё» may be a
 * «е» with a separate mark.
 */
export const searchText = (text: string): string =>
	text
		.normalize('NFC')
		.replace(/\s+/g, ' ')
		.trim()
		.toLowerCase()
		.replace(/ё/g, 'е')

/** How much of the text an excerpt keeps before the match, and after it. */
const BEFORE = 30
const AFTER = 80

/**
 * The text around the first place `needle` (a `searchText`) is found in, on
 * one line; null when it is not there. Cut at words, «…» where it is cut: a
 * word too long for its side — a link — is cut where the room ends.
 */
export function searchExcerpt(raw: string, needle: string): string | null {
	if (!needle || !searchText(raw).includes(needle)) return null
	const { text, source, at } = fold(raw)
	const found = text.indexOf(needle)
	if (found < 0) return null
	const start = at[found]
	const last = at[found + needle.length - 1]
	const end = last + String.fromCodePoint(source.codePointAt(last)!).length

	let from = 0
	const lead = source.slice(0, start).trimStart()
	if (lead.length > BEFORE) {
		from = start - BEFORE
		const word = source.slice(from - 1, start).search(/\s\S*/)
		if (word >= 0) from += word
		else if (/[\uDC00-\uDFFF]/.test(source[from])) from++
	}
	let to = source.length
	if (source.slice(end).trimEnd().length > AFTER) {
		to = end + AFTER
		const word = source.slice(end, to + 1).search(/\s\S*$/)
		if (word >= 0) to = end + word
		else if (/[\uDC00-\uDFFF]/.test(source[to])) to--
	}
	const cut = source.slice(from, to).replace(/\s+/g, ' ').trim()
	return `${from > 0 ? '…' : ''}${cut}${to < source.length ? '…' : ''}`
}
