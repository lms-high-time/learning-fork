import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { HINTS_KEY, useDocumentHints } from '@/composables/useDocumentHints'

// learning-services#975: «Hints» on the course document — on by itself at a
// document opened empty, then as the student chose, in this browser.

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('the hints of the course document', () => {
	it('are on at a document opened empty, off at a started one', () => {
		expect(useDocumentHints(ref(true)).on.value).toBe(true)
		expect(useDocumentHints(ref(false)).on.value).toBe(false)
	})

	it('keep the student’s choice for every document', () => {
		useDocumentHints(ref(false)).toggle()
		expect(localStorage.getItem(HINTS_KEY)).toBe('on')
		expect(useDocumentHints(ref(false)).on.value).toBe(true)
		useDocumentHints(ref(true)).toggle()
		expect(useDocumentHints(ref(true)).on.value).toBe(false)
	})

	it('take the default of another document opened on the page', async () => {
		const empty = ref(true)
		const hints = useDocumentHints(empty)
		empty.value = false
		await nextTick()
		expect(hints.on.value).toBe(false)
	})

	it('work with site data blocked, the default every time', () => {
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
			throw new Error('blocked')
		})
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('blocked')
		})
		const hints = useDocumentHints(ref(true))
		expect(hints.on.value).toBe(true)
		hints.toggle()
		expect(hints.on.value).toBe(false)
	})
})
