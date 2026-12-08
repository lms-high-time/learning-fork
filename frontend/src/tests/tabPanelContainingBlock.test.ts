import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// The bug this guards (lms-high-time/learning-services#926): the course
// outline carries screen-reader-only labels ("3 lessons", the document
// section hints). `sr-only` is `position: absolute`, and the scrolling tab
// panel was not positioned, so those labels took the wrapper above the panel
// as their containing block. The panel then neither clipped nor scrolled
// them; they sat at their static position below the window, and <main> grew a
// second scrollbar beside the panel's own — measured at 1280×993, <main> 1560px
// of content in 993px. jsdom does no layout, so the rule itself is what is
// checked: every tab panel, not just the active one, is positioned.

const source = readFileSync(
	resolve(__dirname, '../components/Layouts/TabbedDetailPage.vue'),
	'utf8'
)
const style = (source.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1] ?? '').replace(
	/\/\*[\s\S]*?\*\//g,
	''
)

describe('TabbedDetailPage tab panel', () => {
	it('is the containing block for what it scrolls', () => {
		expect(style).toMatch(
			/:deep\(\[role='tabpanel'\]\)\s*\{[^}]*position:\s*relative/
		)
	})
})
