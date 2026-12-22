import { onBeforeUnmount, watch, type Ref } from 'vue'
import {
	onBeforeRouteLeave,
	onBeforeRouteUpdate,
	type RouteLocationNormalized,
} from 'vue-router'
import { useEventListener } from '@vueuse/core'
import type { AnswerEditor } from '@/composables/useAnswerEditor'

/**
 * Leaving the course document (learning-services#920) — a link, «Back»,
 * another document — saves the open answer first, and waits a while for
 * writes on their way. What is still not saved then — a refused text, an
 * answer in conflict with the agent, a write that has not come back — is the
 * student's to give up: the page asks. Closing the tab cannot wait for a
 * write, so the browser asks, and only when there is something to lose.
 *
 * A page hidden — another app, another tab, the phone locked — saves the
 * open answer: a phone may end a page in the background with no
 * `beforeunload` at all. Only hidden: the window losing the focus while the
 * page stays in view leaves the field as it is (`DocAnswer`).
 */

/** The save and the writes in flight, waited for no longer than this. */
export const LEAVE_WAIT_MS = 8000

type LeaveEditor = Pick<AnswerEditor, 'save' | 'hurry'> & {
	editing: Readonly<Ref<string | null>>
	conflict: Readonly<Ref<string | null>>
	draftChanged: Readonly<Ref<boolean>>
	unsaved: Readonly<Ref<boolean>>
	settling: Readonly<Ref<boolean>>
}
type LeaveApi = { saving: Readonly<Ref<boolean>> }

/** The prompt itself, apart from the router and the window it answers. */
export function leavePrompt(editor: LeaveEditor, api: LeaveApi) {
	const busy = () => api.saving.value || editor.settling.value

	/** The open answer saved and the writes landed, or the wait over. */
	function settled(): Promise<void> {
		return new Promise((resolve) => {
			let over = false
			let stop: (() => void) | null = null
			const timer = setTimeout(done, LEAVE_WAIT_MS)
			function done() {
				over = true
				clearTimeout(timer)
				stop?.()
				resolve()
			}
			const saved =
				editor.editing.value !== null ? editor.save() : Promise.resolve(true)
			void saved.then(() => {
				if (over) return
				if (!busy()) return done()
				stop = watch(busy, (still) => {
					if (!still) done()
				})
			})
		})
	}

	// A navigation started while an earlier one waits supersedes it: the
	// earlier one must not ask. It lets go rather than refuses: refused, the
	// router would undo the history step of a superseded Back, while let go,
	// its own check finds the navigation cancelled and leaves history alone.
	let runs = 0

	/** Whether the student may go: nothing would be lost, or they said so. */
	async function mayLeave(): Promise<boolean> {
		const run = ++runs
		await settled()
		if (run !== runs) return true
		if (!editor.unsaved.value && !busy()) return true
		return window.confirm(
			__('Some of your text is not saved. Leave the page anyway?')
		)
	}

	/**
	 * Whether closing the tab now would lose a text: one not saved, or one
	 * still on its way — a write, or a deletion that brings its refused texts
	 * back if it is refused.
	 */
	const holdsUnload = () => editor.unsaved.value || busy()

	/**
	 * The page is hidden: the open answer is saved, if the student changed
	 * it. Not in conflict with the agent: unchosen, nothing is written over
	 * the agent's text (design §3.4), and the field waits for the student's
	 * return. Nor untouched: it stays open as the student left it. The
	 * write leaves at once, without the read before it: a phone may freeze
	 * or end a hidden page before that read comes back. So do the saves
	 * already waiting for such a read.
	 */
	function saveHidden() {
		editor.hurry()
		if (editor.editing.value === null) return
		if (editor.conflict.value !== null || !editor.draftChanged.value) return
		void editor.save({ now: true })
	}

	/**
	 * Whether the server holds all the student wrote, once the open answer
	 * is saved and the writes on their way have landed (or the wait is
	 * over): for what reads the document from the server as the page leaves
	 * it open — a file the student downloads (learning-services#975).
	 */
	async function allSaved(): Promise<boolean> {
		await settled()
		return !editor.unsaved.value && !busy()
	}

	return { mayLeave, holdsUnload, saveHidden, allSaved }
}

/** The space the address names, if any (learning-services#961). */
const namedSpace = (route: RouteLocationNormalized) => {
	const space = route.query.space
	return typeof space === 'string' && space ? space : undefined
}

// Another space's copy of the same document is another document.
const sameDocument = (
	to: RouteLocationNormalized,
	from: RouteLocationNormalized
) =>
	to.params.courseName === from.params.courseName &&
	to.params.artifact === from.params.artifact &&
	namedSpace(to) === namedSpace(from)

/**
 * The prompt on the page's way out: the route leaving, the route opening
 * another document (the address moving within this one is no leaving), and
 * the tab closing.
 */
export function useLeavePrompt(editor: LeaveEditor, api: LeaveApi) {
	const prompt = leavePrompt(editor, api)
	onBeforeRouteLeave(() => prompt.mayLeave())
	onBeforeRouteUpdate((to, from) => sameDocument(to, from) || prompt.mayLeave())
	// The page can go without the route changing: the app swaps its layout as
	// the window crosses 640px and mounts the page anew. The open answer is
	// written as it goes — the request leaves at once and needs nothing of the
	// page after — unless it is in conflict with the agent: unchosen, nothing
	// is written over the agent's text (design §3.4). A refused text waiting
	// for «Try again» does not survive the swap.
	onBeforeUnmount(() => {
		editor.hurry()
		if (editor.editing.value !== null) void editor.save({ now: true })
	})
	useEventListener(window.document, 'visibilitychange', () => {
		if (window.document.visibilityState === 'hidden') prompt.saveHidden()
	})
	// Where a page goes without being hidden first (some browsers'
	// back-forward cache); after `visibilitychange` it finds nothing open.
	useEventListener(window, 'pagehide', () => prompt.saveHidden())
	useEventListener(window, 'beforeunload', (event: BeforeUnloadEvent) => {
		if (!prompt.holdsUnload()) return
		event.preventDefault()
		event.returnValue = ''
	})
	return prompt
}
