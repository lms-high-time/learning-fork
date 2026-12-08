import { computed, reactive, ref, watch, type Ref } from 'vue'
import {
	isMany,
	type CellValue,
	type DocBlock,
	type DocRow,
} from '@/utils/documentTable'
import { ONE_RECORD } from '@/utils/documentView'
import type { DocumentApi } from '@/composables/useDocument'

/**
 * The one answer of the course document open for editing in place
 * (learning-services#920, design §3): its draft, the value it was opened on,
 * the agent's text written meanwhile, and the text a refused write left
 * behind. The document itself, its optimistic writes and its reads are
 * `useDocument`'s; this only decides what to write and when not to.
 *
 * An answer has one write at a time: while its write and the read back after
 * it are in flight, it does not open. A second save racing the first would
 * leave which text the server keeps to the order the requests land in.
 */

/** What the editor needs of `useDocument`. */
export type AnswerApi = Pick<
	DocumentApi,
	'document' | 'showsOpened' | 'setField' | 'setCell'
>

export interface AnswerAddress {
	block: string
	/** A row's id in a «many», `ONE_RECORD` in a «one». */
	record: string
	column: string
}

// Block and column keys are the course's identifiers and row ids are the
// server's («A1»), so in practice the id reads `block|record|column`. A key
// is still not promised to be free of `|`: the bar and the escape itself are
// escaped, which leaves plain keys as they are and keeps the split exact.
const escape = (part: string) => part.replace(/%/g, '%25').replace(/\|/g, '%7C')
const unescape = (part: string) =>
	part.replace(/%7C/g, '|').replace(/%25/g, '%')

/** The id an answer goes by on the page. */
export const answerId = (block: string, record: string, column: string) =>
	[block, record, column].map(escape).join('|')

export function parseAnswerId(id: string): AnswerAddress | null {
	const parts = id.split('|')
	if (parts.length !== 3) return null
	const [block, record, column] = parts.map(unescape)
	return { block, record, column }
}

/** What the student typed into an answer whose row the agent deleted. */
export interface DroppedAnswer {
	id: string
	text: string
}

/**
 * A refused write: its text and the server's text it was to replace.
 * `useDocument` shows a write at once, and after a refusal its read back may
 * fail too: the page may then show the refused text as if it were the
 * server's. Either of the two is not the agent's.
 */
interface Refused {
	before: string
	text: string
}

const same = (a: string, b: string) => a.trim() === b.trim()
const isOurs = (kept: Refused, value: string) =>
	same(value, kept.before) || same(value, kept.text)

export function useAnswerEditor(api: AnswerApi) {
	const editing = ref<string | null>(null)
	const draft = ref('')
	// What the server held when the answer was opened — after a refused
	// write, the text that write was to replace. A save compares with it,
	// not with what the server holds now: an answer left untouched must not
	// send its old text over what the agent wrote meanwhile.
	const base = ref('')
	// The open answer's refused text, which the page may show as the
	// server's: not the agent's either.
	const own = ref<string | null>(null)
	/** Text of refused writes, by answer: shown in place until written. */
	const failed = ref<Record<string, string>>({})
	/** Texts of answers whose row the agent deleted: told, then cleared. */
	const dropped = ref<DroppedAnswer[]>([])
	/** Answers whose write, and the read back after it, are in flight. */
	const savingIds = reactive(new Set<string>())
	const refused = new Map<string, Refused>()
	// Each document the page opens is a new round: answers to writes made
	// for the last one are not this one's news.
	let round = 0

	/** The answer's place in the document read; null when it is not there. */
	function locate(id: string): {
		block: DocBlock
		column: string
		/** The row of a «many»; none for a «one». */
		row?: DocRow
		values: Record<string, CellValue>
	} | null {
		const address = parseAnswerId(id)
		const block = address
			? api.document.value?.blocks.find((b) => b.key === address.block)
			: undefined
		if (!address || !block) return null
		const { column } = address
		if (!block.columns.some((c) => c.key === column)) return null
		if (!isMany(block))
			return address.record === ONE_RECORD
				? { block, column, values: block.values ?? {} }
				: null
		const row = (block.items ?? []).find((r) => r.id === address.record)
		return row ? { block, column, row, values: row } : null
	}

	/** The answer as the server holds it; undefined when it is not there. */
	function stored(id: string): string | undefined {
		const found = locate(id)
		return found ? String(found.values[found.column] ?? '') : undefined
	}

	/** The document is read, and the answer's record is not in it. */
	const gone = (id: string) =>
		api.document.value !== null && stored(id) === undefined

	// The agent's text, while it differs from the value the answer was opened
	// on and from the student's refused text. Computed rather than set by a
	// watcher, so a save in the same tick as the read that brought the
	// agent's text still sees it.
	const conflict = computed<string | null>(() => {
		if (editing.value === null) return null
		const now = stored(editing.value)
		if (now === undefined) return null
		const ours =
			same(now, base.value) || (own.value !== null && same(now, own.value))
		return ours ? null : now
	})

	function forget(id: string) {
		if (!(id in failed.value)) return
		const rest = { ...failed.value }
		delete rest[id]
		failed.value = rest
	}

	function close() {
		editing.value = null
		draft.value = ''
		base.value = ''
		own.value = null
	}

	/**
	 * Whether the open answer's draft is nothing new to write: it is what the
	 * answer was opened on. After a refusal never — nothing is known to be
	 * saved, and the page may show the refused text as if it were.
	 */
	const unchanged = (id: string) =>
		!refused.has(id) && same(draft.value, base.value)

	/**
	 * The open answer's record is gone: the agent deleted the row. Nothing is
	 * written, there is no record to write to; what the student typed is
	 * handed to the page to tell them.
	 */
	function drop() {
		const id = editing.value
		if (id === null) return
		if (!unchanged(id))
			dropped.value = [...dropped.value, { id, text: draft.value }]
		close()
	}

	watch(
		() => editing.value !== null && gone(editing.value),
		(isGone) => isGone && drop()
	)
	// A refused text kept for a row the agent deleted since: the row and its
	// retry are gone from the page, so the text is handed over the same way.
	watch(
		() => Object.keys(failed.value).filter(gone),
		(ids) => {
			if (!ids.length) return
			dropped.value = [
				...dropped.value,
				...ids.map((id) => ({ id, text: failed.value[id] })),
			]
			ids.forEach(forget)
		}
	)
	// Another document opened: everything here was the last one's, and the
	// same answer ids would carry it onto this one. The open draft goes too —
	// `useDocument` refuses a write to the document left — so the page must
	// save the open answer, or ask, before it navigates.
	watch(
		() => api.showsOpened.value,
		(shown) => {
			if (shown) return
			round++
			close()
			failed.value = {}
			dropped.value = []
			refused.clear()
			savingIds.clear()
		},
		// With the route, before anything renders the opened document under
		// the last one's kept texts.
		{ flush: 'sync' }
	)

	/** Writes the answer's text over `before`, the server's text it replaces. */
	async function write(
		id: string,
		text: string,
		before: string
	): Promise<boolean> {
		const found = locate(id)
		const started = round
		savingIds.add(id)
		let answer: Awaited<ReturnType<AnswerApi['setField']>> = null
		try {
			if (found)
				answer = found.row
					? await api.setCell(found.block.key, found.row, found.column, text)
					: await api.setField(found.block.key, found.column, text)
		} catch {
			// No answer: not saved, the same as a refusal.
		}
		if (round !== started) return false
		savingIds.delete(id)
		const ok = answer !== null
		if (ok) {
			refused.delete(id)
			forget(id)
		} else if (gone(id)) {
			// The agent deleted the row meanwhile: the text has nowhere to show.
			dropped.value = [...dropped.value, { id, text }]
		} else {
			refused.set(id, { before, text })
			failed.value = { ...failed.value, [id]: text }
		}
		return ok
	}

	function openWith(id: string, text: string, opened: string) {
		forget(id)
		editing.value = id
		draft.value = text
		base.value = opened
		own.value = refused.get(id)?.text ?? null
	}

	/** Closes the open answer, saving it, to open another; false if it stays. */
	function leaveFor(id: string): boolean {
		if (editing.value === id) return true
		if (savingIds.has(id)) return false
		if (editing.value !== null) void save()
		return editing.value === null
	}

	/**
	 * Opens an answer. Its draft starts from the student's refused text if
	 * there is one, else from `value` — what the page shows for it. The one
	 * open before is saved first; when that one stays open — in conflict with
	 * the agent, the student has not chosen — this one is not opened. Nor is
	 * an answer whose own write is in flight. False when not opened.
	 */
	function open(id: string, value: string): boolean {
		if (editing.value === id) return true
		if (!leaveFor(id)) return false
		const now = stored(id)
		if (now === undefined) return false
		const kept = refused.get(id)
		// A refused text the student gave up, which the agent's text has
		// replaced since: nothing of theirs is left to measure against.
		if (kept && !(id in failed.value) && !isOurs(kept, now)) refused.delete(id)
		openWith(id, failed.value[id] ?? value, refused.get(id)?.before ?? now)
		return true
	}

	/**
	 * Closes the answer and writes it if the text differs from what it was
	 * opened on. In conflict with the agent nothing is written and the answer
	 * stays open; so too while the document is not read (a refused read) —
	 * the draft waits for it. True when nothing needed writing or the write
	 * was taken.
	 */
	function save(): Promise<boolean> {
		const id = editing.value
		if (id === null) return Promise.resolve(true)
		if (api.document.value === null) return Promise.resolve(false)
		if (gone(id)) {
			drop()
			return Promise.resolve(false)
		}
		if (conflict.value !== null) return Promise.resolve(false)
		const text = draft.value.trim()
		const nothingNew = unchanged(id)
		const opened = base.value
		close()
		return nothingNew ? Promise.resolve(true) : write(id, text, opened)
	}

	/**
	 * Closes the answer without writing. When the text was changed, `undo`
	 * opens it again with the same draft and the same value it was opened
	 * on, so what the agent wrote in between still shows as a conflict.
	 */
	function cancel(): { undo: () => void } | null {
		const id = editing.value
		if (id === null) return null
		const text = draft.value
		const opened = base.value
		const changed = !unchanged(id)
		const started = round
		close()
		if (!changed) return null
		return {
			// Answer ids do not name the document: an undo from the last one
			// would open its draft on the same answer of this one. A text of
			// the answer refused since is newer than the draft cancelled.
			undo: () => {
				if (round !== started || editing.value === id) return
				if (id in failed.value) return
				if (leaveFor(id) && stored(id) !== undefined) openWith(id, text, opened)
			},
		}
	}

	/**
	 * The agent's version stays: it is on the page already, and the student's
	 * refused text, if any, is given up.
	 */
	function takeAgent() {
		if (editing.value !== null) refused.delete(editing.value)
		close()
	}

	/** The student's version is written over the agent's. */
	function keepMine(): Promise<boolean> {
		const id = editing.value
		if (id === null) return Promise.resolve(true)
		if (api.document.value === null) return Promise.resolve(false)
		const now = stored(id)
		if (now === undefined) {
			drop()
			return Promise.resolve(false)
		}
		const text = draft.value.trim()
		if (same(text, now)) {
			takeAgent()
			return Promise.resolve(true)
		}
		close()
		return write(id, text, now)
	}

	/**
	 * Writes again the text a refused write left. When the agent has changed
	 * the answer since, nothing is written: the answer opens with the kept
	 * text and the agent's, for the student to choose, as `open` would.
	 */
	function retry(id: string): Promise<boolean> {
		const text = failed.value[id]
		if (text === undefined) return Promise.resolve(true)
		if (savingIds.has(id) || api.document.value === null)
			return Promise.resolve(false)
		const now = stored(id)
		const kept = refused.get(id)
		if (now !== undefined && kept && !isOurs(kept, now)) {
			open(id, text)
			return Promise.resolve(false)
		}
		return write(id, text, kept?.before ?? now ?? '')
	}

	/** What the page shows for an answer: the student's unsaved text first. */
	const valueOf = (id: string, value: string): string =>
		failed.value[id] ?? value

	/** Whether the answer's write is in flight: the page shows «Saving…». */
	const isSaving = (id: string) => savingIds.has(id)

	function clearDropped() {
		dropped.value = []
	}

	return {
		editing: editing as Readonly<Ref<string | null>>,
		draft,
		conflict,
		failed: failed as Readonly<Ref<Record<string, string>>>,
		dropped: dropped as Readonly<Ref<DroppedAnswer[]>>,
		savingIds: savingIds as ReadonlySet<string>,
		isSaving,
		open,
		save,
		cancel,
		takeAgent,
		keepMine,
		retry,
		valueOf,
		clearDropped,
	}
}
