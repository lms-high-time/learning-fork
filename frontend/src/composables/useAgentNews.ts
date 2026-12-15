import { computed, ref, watch, type Ref } from 'vue'
import { call, toast } from 'frappe-ui'
import type { DocumentApi } from '@/composables/useDocument'
import { answerId } from '@/composables/useAnswerEditor'
import { isMany, type DocumentData } from '@/utils/documentTable'
import {
	recordAnchor,
	recordsOf,
	recordTitle,
	sectionAnchor,
	shortLabel,
} from '@/utils/documentView'
import type { ContractAnswer } from '@/utils/postForm'

/** An answer new from the agent: its id on the page and its text now. */
export interface NewAnswerSeen {
	id: string
	value: string
	/** The section's key. */
	block: string
	/** The record's id: a row's, `ONE_RECORD` for a «one». */
	record: string
	/** The answer's short label, as the record shows it. */
	label: string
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
					block: block.key,
					record: record.id,
					label: shortLabel(column, block.columns),
				}))
		})
	)
}

/** A record the agent changed: one line of the banner's list. */
export interface NewsRecord {
	/** Unique on the page: the section's key and the record's id. */
	key: string
	block: string
	record: string
	/** A row of a «many»: the page opens its card. */
	many: boolean
	/** «Section → Record» for a row, the section's title for a «one». */
	title: string
	/** Where the line leads: the record's card, or the section. */
	anchor: string
	/** The short labels of its new answers, in the record's order. */
	labels: string[]
	/** The ids of its new answers. */
	ids: string[]
}

/**
 * The records the answers are in, one line each in document order (a «one»
 * is one record, its section).
 */
export function newsRecords(
	doc: DocumentData | null,
	answers: NewAnswerSeen[]
): NewsRecord[] {
	if (!doc) return []
	const lines = new Map<string, NewsRecord>()
	for (const answer of answers) {
		const key = `${answer.block}\u0000${answer.record}`
		let line = lines.get(key)
		if (!line) {
			const block = doc.blocks.find((b) => b.key === answer.block)
			const record = block
				? recordsOf(block).find((r) => r.id === answer.record)
				: undefined
			if (!block || !record) continue
			const many = isMany(block)
			line = {
				key,
				block: block.key,
				record: record.id,
				many,
				title: many
					? __('{0} → {1}').format(block.title, recordTitle(block, record))
					: block.title,
				anchor: many
					? recordAnchor(block.key, record.id)
					: sectionAnchor(block.key),
				labels: [],
				ids: [],
			}
			lines.set(key, line)
		}
		line.labels.push(answer.label)
		line.ids.push(answer.id)
	}
	return [...lines.values()]
}

/**
 * «Since your last visit, the agent added N answers» (learning-services#953,
 * design §1): which answers are new, the records they are in
 * (learning-services#961), and «Mark as seen». A record opened from the
 * list loses its answers' marks on the page; the server hears of it only
 * with «Mark as seen», which the page sends itself once the last one is
 * opened.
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
	// Each answer shown — its record opened from the list — with the text it
	// was shown with: one the agent rewrote since is new again.
	const shown = ref<ReadonlyMap<string, string>>(new Map())
	const hidden = ref(false)
	const marking = ref(false)
	let round = 0

	// Another document opened: the last one's news is not its.
	watch(
		() => api.showsOpened.value,
		(opened) => {
			if (opened) return
			round++
			shown.value = new Map()
			hidden.value = false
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

	/** The records the answers still new are in, in document order. */
	const records = computed(() => newsRecords(api.document.value, pending.value))

	/**
	 * Shows the answers — their record opened — and they lose their marks.
	 * One `held` (the student's text shows in its place: open, saving, or
	 * refused) keeps it: shown, it would not show the agent's text. Returns
	 * the ids shown.
	 */
	function show(
		ids: string[],
		held: (id: string) => boolean = () => false
	): string[] {
		const now = pending.value.filter(
			(news) => ids.includes(news.id) && !held(news.id)
		)
		if (now.length)
			shown.value = new Map([
				...shown.value,
				...now.map((news): [string, string] => [news.id, news.value]),
			])
		return now.map((news) => news.id)
	}

	/** Marks the answers new again: «Mark as seen» after them failed. */
	function unshow(ids: string[]) {
		if (!ids.some((id) => shown.value.has(id))) return
		const rest = new Map(shown.value)
		for (const id of ids) rest.delete(id)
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
				// since: by its text, as an answer shown from the list.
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
		/** The records they are in: the banner's list. */
		records,
		marking,
		show,
		unshow,
		markSeen,
	}
}

export type AgentNews = ReturnType<typeof useAgentNews>
