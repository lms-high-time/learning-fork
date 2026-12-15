/**
 * A text as a search compares it: case, «ё» and «е», runs of spaces and line
 * breaks make no difference. Composed first: pasted from a Mac, «ё» may be a
 * «е» with a separate mark.
 */
export const searchText = (text: string): string =>
	text
		.normalize('NFC')
		.toLowerCase()
		.replace(/ё/g, 'е')
		.replace(/\s+/g, ' ')
		.trim()
