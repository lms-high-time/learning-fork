import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref, type EffectScope } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { useSaveStatus } from '@/composables/useSaveStatus'
import { leavePrompt } from '@/composables/useLeavePrompt'
import { reachAnchor } from '@/utils/reachAnchor'

// learning-services#920: the parts of the document page that need no page —
// the header's save status, the prompt before leaving, the jump to an anchor.
// The page's own tests run them together.

let scope: EffectScope
beforeEach(() => {
	scope = effectScope()
})
afterEach(() => {
	scope.stop()
	vi.useRealTimers()
	vi.restoreAllMocks()
	document.body.innerHTML = ''
})

describe('the save status', () => {
	function status() {
		const api = {
			lastWrite: ref<{ ok: boolean; at: Date } | null>(null),
			updatedAt: ref<Date | null>(null),
			saving: ref(false),
			showsOpened: ref(true),
		}
		const editor = {
			failed: ref<Record<string, string>>({}),
			editing: ref<string | null>(null),
		}
		const { status } = scope.run(() => useSaveStatus(api, editor))!
		const text = () => status.value?.text ?? ''
		return { api, editor, status, text }
	}

	it('says nothing before anything is written', () => {
		expect(status().text()).toBe('')
	})

	it('says «Saving…» while a write is out, then when it was taken', async () => {
		const { api, text, status: tone } = status()
		api.saving.value = true
		expect(text()).toBe('Saving…')
		api.saving.value = false
		api.lastWrite.value = { ok: true, at: new Date() }
		await flushPromises()
		expect(text()).toMatch(/^Saved at \S/)
		expect(tone.value?.tone).toBe('saved')
	})

	it('says «Not saved» for a refused write', async () => {
		const { api, text, status: tone } = status()
		api.lastWrite.value = { ok: false, at: new Date() }
		await flushPromises()
		expect(text()).toBe('Not saved')
		expect(tone.value?.tone).toBe('failed')
	})

	it('says the agent wrote when a read finds the document changed', async () => {
		const { api, text } = status()
		api.updatedAt.value = new Date()
		await flushPromises()
		expect(text()).toMatch(/^The agent wrote at \S/)
	})

	it('leaves a read during the student’s save to the save', async () => {
		const { api, text } = status()
		api.saving.value = true
		api.updatedAt.value = new Date()
		await flushPromises()
		api.saving.value = false
		api.lastWrite.value = { ok: true, at: new Date() }
		await flushPromises()
		expect(text()).toMatch(/^Saved at/)
	})

	it('keeps «Not saved» over the agent while a refused text waits', async () => {
		const { api, editor, text } = status()
		editor.failed.value = { a: 'Олег' }
		api.updatedAt.value = new Date()
		await flushPromises()
		expect(text()).toBe('Not saved')
	})

	it('lets «Not saved» go with the refused text the student gave up', async () => {
		const { api, editor, text } = status()
		api.lastWrite.value = { ok: true, at: new Date() }
		await flushPromises()
		// As the page has it: the write's outcome first, the kept text after.
		api.lastWrite.value = { ok: false, at: new Date() }
		await flushPromises()
		editor.failed.value = { a: 'Олег' }
		await flushPromises()
		expect(text()).toBe('Not saved')
		// Opened again, the text is in the field, not saved yet.
		editor.failed.value = {}
		editor.editing.value = 'a'
		await flushPromises()
		expect(text()).toBe('Not saved')
		// Given up.
		editor.editing.value = null
		await flushPromises()
		expect(text()).toBe('')
	})

	it('keeps «Not saved» of a later refusal when the refused text goes', async () => {
		const { api, editor, text } = status()
		api.lastWrite.value = { ok: false, at: new Date() }
		await flushPromises()
		editor.failed.value = { a: 'Олег' }
		await flushPromises()
		// A row the server would not add, after the answer it refused.
		api.lastWrite.value = { ok: false, at: new Date() }
		await flushPromises()
		editor.failed.value = {}
		await flushPromises()
		expect(text()).toBe('Not saved')
	})

	it('keeps «Not saved» for a refusal that left no text behind', async () => {
		// A row the server would not add, a deletion it refused: no text to
		// give up, so nothing takes the word back but the next write.
		const { api, editor, text } = status()
		api.lastWrite.value = { ok: false, at: new Date() }
		await flushPromises()
		expect(text()).toBe('Not saved')
		// An answer opened and closed with nothing written is no write.
		editor.editing.value = 'a'
		await flushPromises()
		editor.editing.value = null
		await flushPromises()
		expect(text()).toBe('Not saved')
	})

	it('forgets the last document’s news when another opens', async () => {
		const { api, text } = status()
		api.lastWrite.value = { ok: true, at: new Date() }
		await flushPromises()
		api.showsOpened.value = false
		expect(text()).toBe('')
	})
})

describe('the prompt before leaving', () => {
	function prompt(
		state: Partial<{ editing: string | null; unsaved: boolean }> = {}
	) {
		const editor = {
			editing: ref<string | null>(state.editing ?? null),
			conflict: ref<string | null>(null),
			draftChanged: ref(false),
			hurry: vi.fn(),
			unsaved: ref(state.unsaved ?? false),
			settling: ref(false),
			save: vi.fn(async () => {
				editor.editing.value = null
				return true
			}),
		}
		const api = { saving: ref(false) }
		const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
		const { mayLeave, holdsUnload, saveHidden } = leavePrompt(editor, api)
		return { editor, api, confirm, mayLeave, holdsUnload, saveHidden }
	}

	it('saves a changed open answer when the page is hidden', () => {
		const { editor, saveHidden } = prompt({ editing: 'a' })
		editor.draftChanged.value = true
		saveHidden()
		expect(editor.save).toHaveBeenCalledTimes(1)
		// At once: a hidden page may be frozen before a read comes back.
		expect(editor.save).toHaveBeenCalledWith({ now: true })
	})

	it('hurries the saves waiting for a read when the page is hidden', () => {
		const { editor, saveHidden } = prompt()
		saveHidden()
		expect(editor.hurry).toHaveBeenCalledTimes(1)
		expect(editor.save).not.toHaveBeenCalled()
	})

	it('leaves an untouched answer, one in conflict, or none, as they are', () => {
		const { editor, saveHidden } = prompt({ editing: 'a' })
		saveHidden()
		editor.draftChanged.value = true
		editor.conflict.value = 'Агент'
		saveHidden()
		editor.conflict.value = null
		editor.editing.value = null
		saveHidden()
		expect(editor.save).not.toHaveBeenCalled()
	})

	it('lets the student go when nothing is unsaved', async () => {
		const { mayLeave, confirm } = prompt()
		expect(await mayLeave()).toBe(true)
		expect(confirm).not.toHaveBeenCalled()
	})

	it('saves the open answer first', async () => {
		const { mayLeave, editor, confirm } = prompt({ editing: 'a' })
		expect(await mayLeave()).toBe(true)
		expect(editor.save).toHaveBeenCalledTimes(1)
		expect(confirm).not.toHaveBeenCalled()
	})

	it('asks when a text would be lost, and goes by the answer', async () => {
		const { mayLeave, confirm } = prompt({ unsaved: true })
		expect(await mayLeave()).toBe(false)
		expect(confirm).toHaveBeenCalledTimes(1)
		confirm.mockReturnValue(true)
		expect(await mayLeave()).toBe(true)
	})

	it('waits for writes on their way before it decides', async () => {
		const { mayLeave, api, confirm } = prompt()
		api.saving.value = true
		let decided: boolean | undefined
		void mayLeave().then((go) => (decided = go))
		await flushPromises()
		expect(decided).toBeUndefined()
		api.saving.value = false
		await flushPromises()
		expect(decided).toBe(true)
		expect(confirm).not.toHaveBeenCalled()
	})

	it('waits for a deletion’s outcome before it decides', async () => {
		const { mayLeave, editor } = prompt()
		editor.settling.value = true
		let decided: boolean | undefined
		void mayLeave().then((go) => (decided = go))
		await flushPromises()
		expect(decided).toBeUndefined()
		editor.settling.value = false
		await flushPromises()
		expect(decided).toBe(true)
	})

	it('asks rather than waits past eight seconds for a save', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		const { mayLeave, editor, confirm } = prompt({ editing: 'a' })
		editor.save.mockImplementation(() => new Promise(() => {}))
		editor.unsaved.value = true
		let decided: boolean | undefined
		void mayLeave().then((go) => (decided = go))
		await vi.advanceTimersByTimeAsync(7999)
		expect(confirm).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(confirm).toHaveBeenCalledTimes(1)
		expect(decided).toBe(false)
	})

	// Let through, not refused: a refused superseded Back would have the
	// router undo its history step.
	it('asks nothing for a leave the router has since given up', async () => {
		const { mayLeave, editor, confirm } = prompt({
			editing: 'a',
			unsaved: true,
		})
		let saved!: (ok: boolean) => void
		const saving = new Promise<boolean>((resolve) => (saved = resolve))
		editor.save.mockImplementation(() => saving)
		const first = mayLeave()
		const second = mayLeave()
		saved(false)
		await flushPromises()
		expect(await first).toBe(true)
		await second
		expect(confirm).toHaveBeenCalledTimes(1)
	})

	it('holds the tab from closing only while something is unsaved', () => {
		const { holdsUnload, editor, api } = prompt()
		expect(holdsUnload()).toBe(false)
		editor.unsaved.value = true
		expect(holdsUnload()).toBe(true)
		editor.unsaved.value = false
		api.saving.value = true
		expect(holdsUnload()).toBe(true)
		api.saving.value = false
		// A deletion whose refused texts come back if it is refused.
		editor.settling.value = true
		expect(holdsUnload()).toBe(true)
	})
})

describe('reaching an anchor', () => {
	beforeEach(() => {
		Element.prototype.scrollIntoView = vi.fn()
	})

	it('scrolls to the anchor and puts the focus on it for the jump only', () => {
		document.body.innerHTML = '<section id="s">x</section><button>b</button>'
		const target = document.getElementById('s')!
		reachAnchor('s')
		expect(target.scrollIntoView).toHaveBeenCalledWith({
			behavior: 'smooth',
			block: 'start',
		})
		expect(document.activeElement).toBe(target)
		expect(target.getAttribute('tabindex')).toBe('-1')
		document.querySelector('button')!.focus()
		expect(target.hasAttribute('tabindex')).toBe(false)
	})

	it('goes to the fallback for an anchor missing or hidden', () => {
		document.body.innerHTML =
			'<section id="s"><div hidden><p id="r">r</p></div></section>'
		reachAnchor('r', { fallback: 's' })
		expect(document.activeElement?.id).toBe('s')
		reachAnchor('gone', { fallback: 's' })
		expect(document.activeElement?.id).toBe('s')
	})

	it('keeps a tabindex the element has of its own', () => {
		document.body.innerHTML =
			'<div id="d" tabindex="0">d</div><a href="#">a</a>'
		reachAnchor('d', { behavior: 'auto' })
		expect(document.getElementById('d')!.scrollIntoView).toHaveBeenCalledWith({
			behavior: 'auto',
			block: 'start',
		})
		document.querySelector('a')!.focus()
		expect(document.getElementById('d')!.getAttribute('tabindex')).toBe('0')
	})

	it('reports whether it found anything', () => {
		expect(reachAnchor('nowhere')).toBeNull()
	})
})
