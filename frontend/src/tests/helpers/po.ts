import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// msgid → msgstr. The file is single-line entries, but a wrapped one
// (`msgid ""` then continuation lines) is read too. An entry with a context or
// marked fuzzy never reaches `__()`, so it does not count.
export const parsePo = (text: string): Map<string, string> => {
	const entries = new Map<string, string>()
	for (const block of text.split(/\n\s*\n/)) {
		if (/^#,.*\bfuzzy\b/m.test(block) || /^msgctxt /m.test(block)) continue
		const field = (name: string): string | undefined => {
			const m = block.match(
				new RegExp(
					`^${name} ("(?:[^"\\\\]|\\\\.)*")((?:\\n"(?:[^"\\\\]|\\\\.)*")*)`,
					'm'
				)
			)
			if (!m) return undefined
			return (m[1] + m[2])
				.split('\n')
				.map((part) => JSON.parse(part) as string)
				.join('')
		}
		const id = field('msgid')
		const str = field('msgstr')
		if (id && str !== undefined) entries.set(id, str)
	}
	return entries
}

/** The Russian catalogue the server serves, as `__()` receives it. */
export const readRuPo = (): Map<string, string> =>
	parsePo(readFileSync(resolve(process.cwd(), '../lms/locale/ru.po'), 'utf8'))
