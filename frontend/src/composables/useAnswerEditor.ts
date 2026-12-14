import { computed, reactive, readonly, ref, watch } from 'vue'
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
 * An answer has one write at a time: while its write and the reads before
 * and after it are in flight, it does not open. A second save racing the
 * first would leave which text the server keeps to the order the requests
 * land in.
 *
 * A save reads the document once more before it writes: the socket's event
 * of the agent's write may come late or not at all, and a save measured only
 * against the screen would write over the agent's text unseen. What remains
 * is the agent writing between that read and the write; the server does not
 * check the text it replaces.
 */

/** What the editor needs of `useDocument`. */
export type AnswerApi = Pick<
	DocumentApi,
	'document' | 'showsOpened' | 'setField' | 'setCell' | 'reread'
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

/**
 * The element id of an answer's field while it is open, for the page to
 * reach it (the gaps panel, to an answer in conflict). Letters, digits and
 * hyphens stay; every other character, `_` included, is written as `_hex_`:
 * the id is unique per answer and safe in a CSS selector as well.
 */
export const answerFieldId = (id: string) => 'answer-' + safeId(id)

/**
 * The element id of an answer as it shows, open or not, for the page to
 * take the reader to it (the agent's new answers, one by one).
 */
export const answerBoxId = (id: string) => 'reply-' + safeId(id)

const safeId = (id: string) =>
	Array.from(id, (ch) =>
		/[A-Za-z0-9-]/.test(ch) ? ch : `_${ch.codePointAt(0)!.toString(16)}_`
	).join('')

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
 * A text the server refused, kept until it is written or given up.
 *
 * `useDocument` puts a write on screen before the server answers and reads
 * the document back after a refusal. If that read fails too, the screen keeps
 * showing the refused text as if the server held it. So for an answer with a
 * kept text, the server may hold either `before` or `text`; neither of them
 * is a change by the agent.
 */
interface Kept {
	/** The server's text the refused write was to replace. */
	before: string
	/** The student's refused text. */
	text: string
	/**
	 * Shown in place with «Not saved», except while the answer is open: the
	 * text is in the draft then.
	 */
	shown: boolean
}

const same = (a: string, b: string) => a.trim() === b.trim()

/**
 * How long a save waits for its read of the document before it writes
 * without it: a read that hangs must not hold the student's text back.
 */
export const FRESH_READ_WAIT_MS = 4000

/**
 * Whether the stored text `now` is the agent's: none of the text the student
 * started from, their text being written, their refused text.
 */
const theAgents = (now: string, from: string, text: string, own?: string) =>
	!same(now, from) && !same(now, text) && !(own !== undefined && same(now, own))

export function useAnswerEditor(api: AnswerApi) {
	const editing = ref<string | null>(null)
	const draft = ref('')
	// What the server held when the answer was opened, or for an answer with
	// a kept text, the text the refused write was to replace. A save is
	// measured against this, not against what the server holds now: an
	// answer the student did not touch must not send its old text over what
	// the agent wrote meanwhile.
	const base = ref('')
	const kept = ref<Record<string, Kept>>({})
	const dropped = ref<DroppedAnswer[]>([])
	// Answers whose write, and the reads before and after it, are in flight.
	const saving = reactive(new Set<string>())
	// The text of each answer whose save reads the document before it
	// writes: shown meanwhile, as the write itself shows it.
	const reading = reactive(new Map<string, string>())
	// Each such save's way to stop waiting for its read (`hurry`).
	const hurries = new Set<() => void>()
	// Answers of a record the student is deleting: they do not open until
	// the deletion ends (`forget`).
	const forgotten = new Set<string>()
	// Deletions whose outcome has not come back to `forget`'s handle yet.
	const forgetting = ref(0)
	// How many writes each answer has had: an undo older than the last one
	// would bring back a draft from before it.
	const writes = new Map<string, number>()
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

	function keep(id: string, record: Kept) {
		kept.value = { ...kept.value, [id]: record }
	}

	function release(id: string) {
		if (!(id in kept.value)) return
		const rest = { ...kept.value }
		delete rest[id]
		kept.value = rest
	}

	/**
	 * The screen may show the answer's refused text as the server's: what is
	 * stored is the kept text, and nothing confirms the server has it.
	 */
	function unconfirmed(id: string): boolean {
		const record = kept.value[id]
		const now = stored(id)
		return !!record && now !== undefined && same(now, record.text)
	}

	// The agent's text, while the open answer's stored value is none of: the
	// value it was opened on, the student's kept text, the draft itself.
	// Computed rather than set by a watcher, so a save in the same tick as the
	// read that brought the agent's text still sees it.
	// The trade-off: if the agent writes exactly the student's kept text,
	// that is taken for the student's own and not flagged — the two are the
	// same text, and only the agent's later edits would be lost.
	const conflict = computed<string | null>(() => {
		const id = editing.value
		if (id === null) return null
		const now = stored(id)
		if (now === undefined) return null
		return theAgents(now, base.value, draft.value, kept.value[id]?.text)
			? now
			: null
	})

	function close() {
		editing.value = null
		draft.value = ''
		base.value = ''
	}

	/** Whether closing the open answer gives up a text of the student's. */
	const changed = (id: string) =>
		id in kept.value || !same(draft.value, base.value)

	/**
	 * The open answer's record is gone: the agent deleted the row. Nothing is
	 * written, there is no record to write to; what the student typed is
	 * handed to the page to tell them.
	 */
	function drop() {
		const id = editing.value
		if (id === null) return
		if (changed(id))
			dropped.value = [...dropped.value, { id, text: draft.value }]
		release(id)
		close()
	}

	watch(
		() => editing.value !== null && gone(editing.value),
		(isGone) => isGone && drop()
	)
	// A kept text whose row the agent deleted: the row and its «Retry» are no
	// longer on the page, so the text is handed over like the open answer's.
	// An answer whose write is in flight is left to `write`, which hands its
	// text over itself if it is refused. The list goes to the watcher as one
	// string, so it runs only when the list changes, not on every new array.
	watch(
		() =>
			JSON.stringify(
				Object.keys(kept.value).filter(
					(id) => kept.value[id].shown && !saving.has(id) && gone(id)
				)
			),
		(list) => {
			for (const id of JSON.parse(list) as string[]) {
				dropped.value = [...dropped.value, { id, text: kept.value[id].text }]
				release(id)
			}
		}
	)
	// Another document opened: everything here was the last one's, and the
	// same answer ids would carry it onto this one. That includes the open
	// draft (`useDocument` would refuse to write it to the new document), so
	// the page must save the open answer, or ask, before it navigates.
	watch(
		() => api.showsOpened.value,
		(shown) => {
			if (shown) return
			round++
			close()
			kept.value = {}
			dropped.value = []
			saving.clear()
			reading.clear()
			writes.clear()
			forgotten.clear()
			forgetting.value = 0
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
		saving.add(id)
		writes.set(id, (writes.get(id) ?? 0) + 1)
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
		saving.delete(id)
		const ok = answer !== null
		if (ok) release(id)
		else if (gone(id)) {
			// The agent deleted the row meanwhile: the text has nowhere to show.
			dropped.value = [...dropped.value, { id, text }]
			release(id)
		} else keep(id, { before, text, shown: true })
		return ok
	}

	/**
	 * Reads the document, then writes the answer's text over `before` —
	 * unless the document then shows the agent changed the answer since:
	 * nothing is written, and the answer opens again in conflict with the
	 * agent's text. If another answer is open by then, the text is kept
	 * instead, as a refused one: its «Try again» opens the conflict. A read
	 * that fails, takes longer than `FRESH_READ_WAIT_MS` or is cut short by
	 * `hurry`, does not hold the text back: it is measured against the document as the page last
	 * read it, as without the read. A read the server refuses leaves no
	 * document to measure against: the text waits as when the save began
	 * with none.
	 */
	async function writeFresh(
		id: string,
		text: string,
		before: string
	): Promise<boolean> {
		const started = round
		saving.add(id)
		reading.set(id, text)
		let cut!: () => void
		const waited = new Promise<boolean>((resolve) => {
			cut = () => resolve(false)
		})
		const timer = setTimeout(cut, FRESH_READ_WAIT_MS)
		hurries.add(cut)
		const read = await Promise.race([
			api.reread().then(
				() => true,
				() => false
			),
			waited,
		])
		clearTimeout(timer)
		hurries.delete(cut)
		if (round !== started) return false
		reading.delete(id)
		const holdBack = () => {
			saving.delete(id)
			if (editing.value === null) openWith(id, text, before)
			else keep(id, { before, text, shown: true })
			return false
		}
		if (api.document.value === null) return holdBack()
		if (gone(id)) {
			saving.delete(id)
			dropped.value = [...dropped.value, { id, text }]
			release(id)
			return false
		}
		const now = stored(id)!
		if (theAgents(now, before, text, kept.value[id]?.text)) return holdBack()
		// The server holds the text already: as read just now, or as last
		// read if that read confirms it (`unconfirmed`).
		if (same(now, text) && (read || !unconfirmed(id))) {
			saving.delete(id)
			release(id)
			return true
		}
		return write(id, text, before)
	}

	function openWith(id: string, text: string, opened: string) {
		const record = kept.value[id]
		if (record) keep(id, { ...record, shown: false })
		editing.value = id
		draft.value = text
		base.value = opened
	}

	/** Closes the open answer, saving it, to open another; false if it stays. */
	function leaveFor(id: string): boolean {
		if (editing.value === id) return true
		if (saving.has(id)) return false
		if (editing.value !== null) void save()
		return editing.value === null
	}

	/**
	 * Opens an answer, its draft the student's kept text if there is one, else
	 * what the server holds. The answer open before is saved first; if it
	 * stays open (in conflict with the agent, the student has not chosen),
	 * this one does not open. Nor does an answer whose own write is in flight,
	 * or one the document does not have. False when not opened.
	 */
	function open(id: string): boolean {
		if (editing.value === id) return true
		if (forgotten.has(id)) return false
		if (!leaveFor(id)) return false
		const now = stored(id)
		if (now === undefined) return false
		const record = kept.value[id]
		openWith(id, record?.text ?? now, record?.before ?? now)
		return true
	}

	/**
	 * Saves the open answer: writes the draft unless it is what the server
	 * holds — then it only closes. It closes at once; the write waits for a
	 * read of the document (`writeFresh`). With `now`, the write leaves at
	 * once, measured against the page alone: for a page that may not be
	 * there when the read comes back — hidden, which a phone may freeze or
	 * end, or going.
	 *
	 * True: closed, and nothing needed writing or the write was taken.
	 * False, still open: in conflict with the agent, or the document is not
	 * read (a refused read; the draft waits for it).
	 * False, open again: the read before the write found the agent's text.
	 * False, closed: the write was refused (the text is kept, see `failed`),
	 * the agent changed the answer while another one opened (kept the same
	 * way), or the agent deleted the row (the text is in `dropped`).
	 */
	function save({ now = false }: { now?: boolean } = {}): Promise<boolean> {
		const id = editing.value
		if (id === null) return Promise.resolve(true)
		if (api.document.value === null) return Promise.resolve(false)
		if (gone(id)) {
			drop()
			return Promise.resolve(false)
		}
		if (conflict.value !== null) return Promise.resolve(false)
		const text = draft.value.trim()
		const before = base.value
		if (!unconfirmed(id) && same(text, stored(id)!)) {
			release(id)
			close()
			return Promise.resolve(true)
		}
		close()
		return now ? write(id, text, before) : writeFresh(id, text, before)
	}

	/**
	 * Closes the answer without writing. When that gives up a text of the
	 * student's, `undo` opens it again with the same draft, measured against
	 * the same value, so what the agent wrote in between shows as a
	 * conflict. `undo` is false when it could not open the answer, or the
	 * answer was written since; the page then stops or keeps offering it.
	 */
	function cancel(): { undo: () => boolean } | null {
		const id = editing.value
		if (id === null) return null
		const text = draft.value
		const opened = base.value
		const record = kept.value[id]
		const givesUp = changed(id)
		const started = round
		const writesBefore = writes.get(id) ?? 0
		// A kept text given up is released, unless the screen may still show
		// it as the server's: then it stays, marked «Not saved» with its
		// «Retry» again, so the page does not show it as saved. The undo
		// brings back the draft and the value it was opened on, not a
		// released text: if the agent writes that text later, it is the
		// agent's.
		if (record && unconfirmed(id)) keep(id, { ...record, shown: true })
		else if (record) release(id)
		close()
		if (!givesUp) return null
		return {
			// Answer ids do not name the document: an undo from the last one
			// would open its draft on the same answer of this one.
			undo: () => {
				if (round !== started) return false
				// Open again already: restored only if it holds the same draft.
				if (editing.value === id) return same(draft.value, text)
				// Written since, by the student: the draft is older than that.
				if ((writes.get(id) ?? 0) !== writesBefore) return false
				if (forgotten.has(id)) return false
				if (!leaveFor(id) || stored(id) === undefined) return false
				openWith(id, text, opened)
				return true
			},
		}
	}

	/**
	 * Puts the focus on the open answer's field while it is in conflict with
	 * the agent: a control the conflict kept from opening another answer is
	 * not silent, the student lands on the choice to make first. True when
	 * it did.
	 */
	function toConflict(): boolean {
		const id = editing.value
		if (id === null || conflict.value === null) return false
		const field = document.getElementById(answerFieldId(id))
		field?.focus()
		return !!field
	}

	/** The agent's version stays: it is on the page already. */
	function takeAgent() {
		if (editing.value !== null) release(editing.value)
		close()
	}

	/**
	 * The student's version is written over the agent's — the one on screen:
	 * if the read before the write finds a newer one, the answer opens again
	 * in conflict with that.
	 */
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
		return writeFresh(id, text, now)
	}

	/**
	 * Writes the kept text again. If the agent has changed the answer since,
	 * nothing is written: the answer opens with the kept text in conflict
	 * with the agent's, for the student to choose.
	 */
	function retry(id: string): Promise<boolean> {
		const record = kept.value[id]
		if (!record?.shown) return Promise.resolve(true)
		if (saving.has(id) || api.document.value === null)
			return Promise.resolve(false)
		const now = stored(id)
		if (
			now !== undefined &&
			!same(now, record.before) &&
			!same(now, record.text)
		) {
			open(id)
			return Promise.resolve(false)
		}
		return writeFresh(id, record.text, record.before)
	}

	/**
	 * The student deletes the answers' record: their refused texts go with
	 * it. Kept, the deletion would read as the agent's and the texts be
	 * handed over as lost (`dropped`). The page brings them back with the
	 * record if the student returns it.
	 *
	 * Until the deletion ends, the answers do not open — from the gaps panel,
	 * by an undo: the field would hold the server's text while the refused
	 * one waits to come back, and saving it would release that one for good.
	 * The handle ends it with the outcome. Taken, the answers stay closed.
	 * Refused, they open again and the texts come back, or are handed over
	 * as lost if the agent deleted the record meanwhile — unless another
	 * document opened, or the answer has a text kept since.
	 */
	function forget(ids: Iterable<string>): (deleted: boolean) => void {
		const list = [...ids]
		const given: [string, Kept][] = []
		for (const id of list) {
			forgotten.add(id)
			const record = kept.value[id]
			if (!record) continue
			given.push([id, record])
			release(id)
		}
		const started = round
		forgetting.value++
		let ended = false
		return (deleted) => {
			if (ended) return
			ended = true
			if (round !== started) return
			forgetting.value--
			// Taken, they stay closed: a failed read back may leave the row on
			// the page, and the server has none to write to. The next document
			// opened clears them. Kept closed for good is safe: the server never
			// gives a deleted row's id to another (`_следующий_id` in
			// lms_frappe_app's agent_learning/artifacts/data.py keeps `seq`),
			// so no later row comes under these answer ids.
			if (deleted) return
			for (const id of list) forgotten.delete(id)
			for (const [id, record] of given) {
				if (id in kept.value) continue
				// The agent deleted the record meanwhile: lost after all.
				if (gone(id))
					dropped.value = [...dropped.value, { id, text: record.text }]
				// Kept again, also while the document is not read: the next
				// read shows it, or hands it over if the record is gone.
				else keep(id, record)
			}
		}
	}

	/**
	 * Resolves once none of the answers has a write in flight. The watcher
	 * stops itself then; another document opened ends every write, and it
	 * with them.
	 */
	function settle(ids: Iterable<string>): Promise<void> {
		const list = [...ids]
		const busy = () => list.some((id) => saving.has(id))
		if (!busy()) return Promise.resolve()
		return new Promise((resolve) => {
			const stop = watch(busy, (still) => {
				if (still) return
				stop()
				resolve()
			})
		})
	}

	/** Texts the server refused, by answer, shown in place until written. */
	const failed = computed(() =>
		Object.fromEntries(
			Object.entries(kept.value)
				.filter(([, record]) => record.shown)
				.map(([id, record]) => [id, record.text])
		)
	)

	// What leaving the page now would lose: the open draft changed, a write
	// still on its way, a refused text waiting for «Try again».
	const unsaved = computed(
		() =>
			(editing.value !== null && changed(editing.value)) ||
			saving.size > 0 ||
			Object.values(kept.value).some((record) => record.shown)
	)

	// Something still on its way that may leave a text behind: a write, or a
	// deletion that would bring its refused texts back if it is refused.
	const settling = computed(() => saving.size > 0 || forgetting.value > 0)

	return {
		editing: readonly(editing),
		draft,
		conflict,
		failed,
		/** Texts of answers whose row the agent deleted: told, then cleared. */
		dropped: readonly(dropped),
		/**
		 * A text of the student's the server does not hold yet: the page asks
		 * before it is left.
		 */
		unsaved,
		/** The open answer holds a text of the student's the server does not. */
		draftChanged: computed(
			() => editing.value !== null && changed(editing.value)
		),
		/**
		 * A write or a deletion's outcome still to come: until it does,
		 * `unsaved` may change.
		 */
		settling,
		/** Whether the answer's write is in flight: the page shows «Saving…». */
		isSaving: (id: string) => saving.has(id),
		open,
		save,
		cancel,
		toConflict,
		takeAgent,
		keepMine,
		retry,
		/**
		 * What the page shows for an answer: a refused text first, then one
		 * whose save is reading the document before it writes.
		 */
		valueOf: (id: string, value: string) =>
			failed.value[id] ?? reading.get(id) ?? value,
		/**
		 * Whether an answer is on the page: filled, open, with a write in
		 * flight or refused — each holds something to see — or empty when the
		 * page shows empty answers.
		 */
		shows: (id: string, value: string, showEmpty: boolean) =>
			showEmpty ||
			(failed.value[id] ?? reading.get(id) ?? value).trim() !== '' ||
			editing.value === id ||
			saving.has(id) ||
			id in failed.value,
		forget,
		settle,
		/**
		 * Saves waiting for their read of the document write now, measured
		 * against the page: for a page that may not be there when the reads
		 * come back.
		 */
		hurry: () => {
			for (const cut of [...hurries]) cut()
		},
		clearDropped: () => {
			dropped.value = []
		},
	}
}

/** The editor the page shares with each of its answers. */
export type AnswerEditor = ReturnType<typeof useAnswerEditor>
