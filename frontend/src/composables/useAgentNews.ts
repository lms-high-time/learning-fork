import { computed, ref, watch, type Ref } from 'vue'
import { call, toast } from 'frappe-ui'
import type { DocumentApi } from '@/composables/useDocument'
import { answerId } from '@/composables/useAnswerEditor'
import type { DocumentData } from '@/utils/documentTable'
import { recordsOf } from '@/utils/documentView'
import type { ContractAnswer } from '@/utils/postForm'

/**
 * The answers the agent wrote since the student last looked, as answer ids
 * in document order: the server's `new_since_visit`, put in the page's order
 * whatever order it came in, and only what the page shows — a section, row
 * or column gone since is left out.
 */
export function newAnswerIds(doc: DocumentData | null): string[] {
	const listed = doc?.new_since_visit ?? []
	if (!doc || !listed.length) return []
	const wanted = new Set(
		listed.map(
			(news) => `${news.block}\u0000${news.row ?? ''}\u0000${news.column}`
		)
	)
	return doc.blocks.flatMap((block) =>
		recordsOf(block).flatMap((record) => {
			// A «one»'s record has no row on the server: `row` is null.
			const row = block.rows === 'many' ? record.id : ''
			return block.columns
				.filter((column) =>
					wanted.has(`${block.key}\u0000${row}\u0000${column.key}`)
				)
				.map((column) => answerId(block.key, record.id, column.key))
		})
	)
}

/**
 * «Since your last visit, the agent added N answers» (learning-services#953,
 * design §1): which answers are new, the ones shown one by one, and «Mark as
 * seen». An answer shown one by one loses its mark on the page; the server
 * hears of it only with «Mark as seen», which the page sends itself once the
 * last one is shown.
 *
 * Marked seen up to the document the page shows — its `modified` — not up to
 * the moment of the click: what the agent wrote in between is still new
 * (`artifact_seen`). Until the read after it lands, the marks stay hidden:
 * a read already in flight would bring the old list back.
 */
export function useAgentNews(
	api: Pick<DocumentApi, 'document' | 'space' | 'showsOpened' | 'reread'>,
	course: Ref<string>,
	artifact: Ref<string>
) {
	const shown = ref<ReadonlySet<string>>(new Set())
	const hidden = ref(false)
	const marking = ref(false)
	let round = 0

	// Another document opened: the last one's news is not its.
	watch(
		() => api.showsOpened.value,
		(opened) => {
			if (opened) return
			round++
			shown.value = new Set()
			hidden.value = false
		},
		{ flush: 'sync' }
	)

	const all = computed(() =>
		hidden.value ? [] : newAnswerIds(api.document.value)
	)
	/** Still marked new, in document order. */
	const pending = computed(() => all.value.filter((id) => !shown.value.has(id)))
	const marked = computed<ReadonlySet<string>>(() => new Set(pending.value))

	/** The next new answer, now shown: its mark goes. Null with none left. */
	function next(): string | null {
		const id = pending.value[0]
		if (!id) return null
		shown.value = new Set([...shown.value, id])
		return id
	}

	async function markSeen(): Promise<boolean> {
		const doc = api.document.value
		if (!doc || marking.value) return false
		const begun = round
		marking.value = true
		let result: ContractAnswer<unknown> | null = null
		try {
			result = (await call('lms_frappe_app.api.student.artifact_seen', {
				course: course.value,
				artifact: artifact.value,
				space: api.space.value,
				...(doc.modified ? { modified: doc.modified } : {}),
			})) as ContractAnswer<unknown>
		} catch {
			// No answer: not marked, the same as a refusal.
		} finally {
			marking.value = false
		}
		if (!result?.ok) {
			toast.error(result?.error?.message || __('Could not mark as seen'))
			return false
		}
		// The page may have left the document meanwhile: then there is
		// nothing on screen to hide.
		if (round !== begun) return true
		hidden.value = true
		shown.value = new Set()
		api.reread().then(
			() => {
				if (round === begun) hidden.value = false
			},
			() => {
				if (round !== begun) return
				// No read after it. The document marked still on screen: its
				// list is all seen. A later read's may hold what came after.
				if (api.document.value === doc) doc.new_since_visit = []
				hidden.value = false
			}
		)
		return true
	}

	return {
		/** How many answers are still marked new. */
		count: computed(() => pending.value.length),
		/** The ids of the answers marked new. */
		marked,
		marking,
		next,
		markSeen,
	}
}

export type AgentNews = ReturnType<typeof useAgentNews>
