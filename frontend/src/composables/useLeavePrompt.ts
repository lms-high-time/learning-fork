import { watch, type Ref } from 'vue'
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
 */

/** The save and the writes in flight, waited for no longer than this. */
export const LEAVE_WAIT_MS = 8000

type LeaveEditor = Pick<AnswerEditor, 'save'> & {
	editing: Readonly<Ref<string | null>>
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

	/** Whether the student may go: nothing would be lost, or they said so. */
	async function mayLeave(): Promise<boolean> {
		await settled()
		if (!editor.unsaved.value && !busy()) return true
		return window.confirm(
			__('Some of your text is not saved. Leave the page anyway?')
		)
	}

	/** Whether closing the tab now would lose a text. */
	const holdsUnload = () => editor.unsaved.value || api.saving.value

	return { mayLeave, holdsUnload }
}

const sameDocument = (
	to: RouteLocationNormalized,
	from: RouteLocationNormalized
) =>
	to.params.courseName === from.params.courseName &&
	to.params.artifact === from.params.artifact

/**
 * The prompt on the page's way out: the route leaving, the route opening
 * another document (the address moving within this one is no leaving), and
 * the tab closing.
 */
export function useLeavePrompt(editor: LeaveEditor, api: LeaveApi) {
	const prompt = leavePrompt(editor, api)
	onBeforeRouteLeave(() => prompt.mayLeave())
	onBeforeRouteUpdate((to, from) => sameDocument(to, from) || prompt.mayLeave())
	useEventListener(window, 'beforeunload', (event: BeforeUnloadEvent) => {
		if (!prompt.holdsUnload()) return
		event.preventDefault()
		event.returnValue = ''
	})
	return prompt
}
