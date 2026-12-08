import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// The bug this guards (lms-high-time/learning-services#922): while the cookie
// banner was open it padded <html> by its height. Every layout here is a frame
// exactly the viewport tall that scrolls inside, so the document came out
// taller than the window — measured at 2560×1440, 1575px of document in a
// 1425px viewport — and the page showed a second vertical scrollbar plus a
// horizontal one. The fix has three parts that only work together: <html>
// carries the opt-out the banner script reads, index.css turns the height the
// script publishes into padding, and each layout's viewport-tall frame wears
// that class. A layout added later without it would put the banner back over
// its bottom edge, so every viewport-tall frame is checked, not a fixed list.
//
// The names `data-consent-inset` and `--cenda-consent-inset` are a contract
// with the banner script, which lives in another repository
// (lms-high-time/learning-services, site/static/analytics.js, `покаОткрыт`).
// Nothing here can see that file: renaming either name on one side only
// keeps both suites green and brings the scrollbars back.

const ROOT = resolve(__dirname, '../..')
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8')

const LAYOUTS = readdirSync(resolve(ROOT, 'src/components/Layouts'))
	.map((name) => `src/components/Layouts/${name}`)
	.filter((path) => path.endsWith('.vue') && /\bh-dvh\b/.test(read(path)))

describe('room under the cookie banner', () => {
	it('tells the banner script that the app keeps the room itself', () => {
		expect(read('index.html')).toMatch(/<html\b[^>]*\sdata-consent-inset[\s>]/)
	})

	it('turns the published height into bottom padding, capped for short screens', () => {
		const css = read('src/index.css').replace(/\/\*[\s\S]*?\*\//g, '')
		expect(css).toMatch(
			/\.consent-inset\s*\{[^}]*padding-bottom:\s*min\(var\(--cenda-consent-inset,\s*0px\),\s*40dvh\)/
		)
	})

	it('finds the layouts', () => {
		expect(LAYOUTS).toEqual(
			expect.arrayContaining([
				'src/components/Layouts/DesktopLayout.vue',
				'src/components/Layouts/MobileLayout.vue',
				'src/components/Layouts/NoSidebarLayout.vue',
			])
		)
	})

	it.each(LAYOUTS)('%s pads its viewport-tall frame', (path) => {
		const frames = [...read(path).matchAll(/class="([^"]*\bh-dvh\b[^"]*)"/g)]
		expect(frames.length).toBeGreaterThan(0)
		for (const [, classes] of frames) {
			expect(classes.split(/\s+/)).toContain('consent-inset')
		}
	})
})
