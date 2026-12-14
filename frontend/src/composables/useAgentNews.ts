import { computed, ref, watch, type Ref } from 'vue'
import { call, toast } from 'frappe-ui'
import type { DocumentApi } from '@/composables/useDocument'
import { answerId } from '@/composables/useAnswerEditor'
import type { DocumentData } from '@/utils/documentTable'
import { recordsOf } from '@/utils/documentView'
import type { ContractAnswer } from '@/utils/postForm'

/** An answer new from the agent: its id on the page and its text now. */
export interface NewAnswerSeen {
	id: string
	value: string
}

/**
 * The answers the agent wrote since the student last looked, in document
 * order: the server's `new_since_visit`, put in the page's order whatever
 * order it came in, and only what the page shows — a section, row or column
 * gone since is left out.
 */
export function newAnswers(doc: DocumentData | null): NewAnswerSeen[] {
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
				.map((column) => ({
					id: answerId(block.key, record.id, column.key),
					value: String(record.values[column.key] ?? ''),
				}))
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
	api: Pick<DocumentApi, 'document' | 'space' | 'showsOpened' | 'refresh'>,
	course: Ref<string>,
	artifact: Ref<string>
) {
	// Each answer shown one by one, with the text it was shown with: one the
	// agent rewrote since is new again.
	const shown = ref<ReadonlyMap<string, string>>(new Map())
	const hidden = ref(false)
	const marking = ref(false)
	// Taking them one by one: from the first one shown until «Mark as seen»
	// or another document. The page keeps the next step in reach meanwhile.
	const stepping = ref(false)
	let round = 0

	// Another document opened: the last one's news is not its.
	watch(
		() => api.showsOpened.value,
		(opened) => {
			if (opened) return
			round++
			shown.value = new Map()
			hidden.value = false
			stepping.value = false
			// A mark still on its way is the last document's: this one's
			// «Mark as seen» does not wait for it.
			marking.value = false
		},
		{ flush: 'sync' }
	)

	const all = computed(() =>
		hidden.value ? [] : newAnswers(api.document.value)
	)
	/** Still marked new, in document order. */
	const pending = computed(() =>
		all.value.filter((news) => shown.value.get(news.id) !== news.value)
	)
	const marked = computed<ReadonlySet<string>>(
		() => new Set(pending.value.map((news) => news.id))
	)

	/**
	 * The next new answer to show, its mark gone. One `held` (the student's
	 * refused text shows in its place) is skipped while another is left: shown,
	 * it would not show the agent's text. With only those left, the first is
	 * returned and keeps its mark. Null with none left.
	 */
	function next(held: (id: string) => boolean = () => false): string | null {
		const news =
			pending.value.find((item) => !held(item.id)) ?? pending.value[0]
		if (!news) return null
		stepping.value = true
		if (!held(news.id))
			shown.value = new Map([...shown.value, [news.id, news.value]])
		return news.id
	}

	/** Marks the answer new again: «Mark as seen» after it failed. */
	function unshow(id: string) {
		if (!shown.value.has(id)) return
		const rest = new Map(shown.value)
		rest.delete(id)
		shown.value = rest
	}

	async function markSeen(): Promise<boolean> {
		const doc = api.document.value
		if (!doc || marking.value) return false
		const begun = round
		// What is marked: the answers new in the document shown, with the
		// text it shows them with.
		const marked = newAnswers(doc)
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
			// Another document opened meanwhile has its own.
			if (round === begun) marking.value = false
		}
		if (!result?.ok) {
			toast.error(result?.error?.message || __('Could not mark as seen'))
			return false
		}
		// The page may have left the document meanwhile: then there is
		// nothing on screen to hide.
		if (round !== begun) return true
		hidden.value = true
		shown.value = new Map()
		stepping.value = false
		// Quietly: a change it finds is told by its own event, which knows
		// who wrote.
		api.refresh().then(
			() => {
				if (round === begun) hidden.value = false
			},
			() => {
				if (round !== begun) return
				// No read after it. What was marked is seen in whatever read
				// the page shows now — a live one may have come in meanwhile,
				// from before the mark — unless the agent has rewritten it
				// since: by its text, as an answer shown one by one.
				shown.value = new Map(marked.map((news) => [news.id, news.value]))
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
		/** Taken one by one, and some are still new: the next step is due. */
		stepping: computed(() => stepping.value && pending.value.length > 0),
		marking,
		next,
		unshow,
		markSeen,
	}
}

export type AgentNews = ReturnType<typeof useAgentNews>
