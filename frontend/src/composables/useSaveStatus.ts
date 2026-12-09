import { computed, ref, watch, type Ref } from 'vue'
import { pageLang } from '@/utils/lang'

/** How the status reads: a write out, taken, or not taken. */
export type SaveTone = 'busy' | 'saved' | 'failed'

export interface SaveStatus {
	text: string
	tone: SaveTone
}

/**
 * The course document's save status, said in its header as a live region
 * (learning-services#920, design §3.2): «Saving…» while a write is out,
 * «Saved at 14:32» once the server took the student's write, «The agent
 * wrote at 14:33» once a read finds the document changed by someone else,
 * «Not saved» when a write was refused or never answered. A refused text
 * still waiting for «Try again» keeps «Not saved»: the agent writing
 * elsewhere does not save it. Null before anything is written.
 */
export function useSaveStatus(
	api: {
		lastWrite: Readonly<Ref<{ ok: boolean; at: Date } | null>>
		updatedAt: Readonly<Ref<Date | null>>
		saving: Readonly<Ref<boolean>>
		showsOpened: Readonly<Ref<boolean>>
	},
	editor: {
		failed: Readonly<Ref<Record<string, string>>>
		editing: Readonly<Ref<string | null>>
	}
) {
	const stamp = ref<{
		time: string
		kind: 'saved' | 'agent' | 'failed'
	} | null>(null)
	const clock = (d: Date) =>
		d.toLocaleTimeString(pageLang(), { timeStyle: 'short' })

	// Whether the last write's refusal left a text kept for «Try again»: a
	// write resets it, a text kept after it sets it (the editor keeps the
	// text once the write has come back refused).
	let holding = false
	watch(
		() => api.lastWrite.value,
		(write) => {
			if (!write) return
			holding = false
			stamp.value = {
				time: clock(write.at),
				kind: write.ok ? 'saved' : 'failed',
			}
		}
	)
	// A read that lands during the student's save does not speak for it: the
	// save's outcome is what the header owes them when it ends.
	watch(
		() => api.updatedAt.value,
		(at) => {
			if (at && !api.saving.value)
				stamp.value = { time: clock(at), kind: 'agent' }
		}
	)
	// Another document opened in the same page: the last one's stamp is not
	// its. With the route, as the document itself forgets its news.
	watch(
		() => api.showsOpened.value,
		(opened) => {
			if (!opened) stamp.value = null
		},
		{ flush: 'sync' }
	)

	// The student gave up the refused text behind the last «Not saved»: the
	// word goes with it. Not back to the «Saved at» before
	// the refusal — that save is older than what was refused, and the header
	// would read as if the refused text had been taken. A refused text opened
	// again leaves the kept list for the field, still not saved: the word
	// stays until the field closes. A refusal that left no text (a row the
	// server would not add) keeps the word until the next write.
	const refused = computed(() => Object.keys(editor.failed.value).length > 0)
	watch(
		() => Object.keys(editor.failed.value).length,
		(now, before) => {
			if (now > before) holding = true
		}
	)
	watch(
		() => !refused.value && editor.editing.value === null,
		(released) => {
			if (!released || !holding) return
			holding = false
			if (stamp.value?.kind === 'failed') stamp.value = null
		}
	)

	const status = computed<SaveStatus | null>(() => {
		if (api.saving.value) return { text: __('Saving…'), tone: 'busy' }
		if (stamp.value?.kind === 'failed' || refused.value)
			return { text: __('Not saved'), tone: 'failed' }
		if (!stamp.value) return null
		return stamp.value.kind === 'agent'
			? {
					text: __('The agent wrote at {0}').format(stamp.value.time),
					tone: 'saved',
			  }
			: { text: __('Saved at {0}').format(stamp.value.time), tone: 'saved' }
	})

	return { status }
}
