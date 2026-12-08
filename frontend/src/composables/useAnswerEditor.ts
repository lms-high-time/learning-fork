import { computed, ref, watch, type Ref } from 'vue'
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

/** What the student typed into an answer the agent took away meanwhile. */
export interface DroppedAnswer {
	id: string
	text: string
}

export function useAnswerEditor(api: AnswerApi) {
	const editing = ref<string | null>(null)
	const draft = ref('')
	// What the server held when the answer was opened — the text last
	// confirmed, when a write of the answer's own is not. A save compares with
	// it, not with what the server holds now: an answer left untouched must
	// not send its old text over what the agent wrote meanwhile.
	const base = ref('')
	// The open answer's own texts still unconfirmed when it was opened: the
	// server showing one of them is the student's write landing, not the agent.
	const own = ref<string[]>([])
	/** Text of refused writes, by answer: shown in place until written. */
	const failed = ref<Record<string, string>>({})
	/** The last open answer whose record the agent deleted, with its draft. */
	const dropped = ref<DroppedAnswer | null>(null)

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

	/** The answer as the server holds it; undefined when its record is gone. */
	function stored(id: string): string | undefined {
		const found = locate(id)
		return found ? String(found.values[found.column] ?? '') : undefined
	}

	// The agent's text, while it differs from the value the answer was opened
	// on and from the student's own unconfirmed texts. Computed rather than set by a watcher, so a save in the same tick as
	// the read that brought the agent's text still sees it.
	const conflict = computed<string | null>(() => {
		if (editing.value === null) return null
		const now = stored(editing.value)
		if (now === undefined) return null
		const expected = [base.value, ...own.value].map((v) => v.trim())
		return expected.includes(now.trim()) ? null : now
	})

	// Each document the page opens starts clean: the page is not remounted
	// between documents, and the same keys would carry the last one's text.
	// Writes made for the last one are not this one's news.
	let round = 0
	// The last write of each answer: only it decides whether its text is kept.
	let written = 0
	const lastWrite = new Map<string, number>()
	// An answer with writes in flight, or whose last write was refused: the
	// last text written, the server's text the student last saw confirmed,
	// and every text written since. `useDocument` shows a write at once, and
	// after a refusal its read back may fail too, so what the page shows for
	// such an answer is not known to be the server's — only that any of these
	// is the student's, and anything else the agent's.
	// The agent's text the student last chose to write over («keep mine») is
	// kept too: an earlier write of theirs confirmed does not make it news.
	interface Unsaved {
		text: string
		before: string
		ours: string[]
		approved: string[]
	}
	const unsaved = new Map<string, Unsaved>()
	const isOurs = (entry: Unsaved, value: string) =>
		[entry.before, ...entry.ours, ...entry.approved].some(
			(v) => v.trim() === value.trim()
		)
	// The text each answer's last write taken left on the server.
	const settled = new Map<string, string>()
	// Each answer's writes go one after another: sent together, the older
	// one may land last, and its read back would put the older text back.
	const queue = new Map<string, Promise<unknown>>()

	function close() {
		editing.value = null
		draft.value = ''
		base.value = ''
		own.value = []
	}

	/**
	 * The answer's record is gone — the agent deleted the row, or the
	 * document is not this one any more. Nothing is written: there is no
	 * record to write to. What the student typed into a deleted row is
	 * handed to the page to tell them.
	 */
	function drop() {
		const id = editing.value
		if (id === null) return
		const changed = !unchanged(id)
		if (changed && api.showsOpened.value && api.document.value)
			dropped.value = { id, text: draft.value }
		close()
	}

	watch(
		() => editing.value !== null && stored(editing.value) === undefined,
		(gone) => gone && drop()
	)
	// A refused text kept for a row the agent deleted since: the row and its
	// retry are gone from the page, so the text is handed over like the open
	// answer's.
	watch(
		() =>
			api.document.value
				? Object.keys(failed.value).filter((id) => stored(id) === undefined)
				: [],
		(gone) => {
			for (const id of gone) {
				dropped.value = { id, text: failed.value[id] }
				forget(id)
			}
		}
	)
	watch(
		() => api.showsOpened.value,
		(shown) => {
			if (shown) return
			round++
			close()
			failed.value = {}
			dropped.value = null
			lastWrite.clear()
			unsaved.clear()
			settled.clear()
			queue.clear()
		},
		// With the route, before anything renders the opened document under
		// the last one's kept texts.
		{ flush: 'sync' }
	)

	/**
	 * Whether the open answer's draft is nothing new to write. With no write
	 * of its own unconfirmed: when it is what the answer was opened on — with
	 * no conflict, also what the server holds. With a write in flight: when
	 * it is that write's text, which the write carries. After a refusal never:
	 * nothing is known to be saved, and the page may show the refused text as
	 * if it were the server's.
	 */
	function unchanged(id: string): boolean {
		const text = draft.value.trim()
		const entry = unsaved.get(id)
		if (!entry) return text === base.value.trim()
		return lastWrite.has(id) && text === entry.text
	}

	function forget(id: string) {
		if (!(id in failed.value)) return
		const rest = { ...failed.value }
		delete rest[id]
		failed.value = rest
	}

	/**
	 * Writes the answer's text over `before`, the server's text it replaces,
	 * once the answer's write before it is answered. `approved`: `before` is
	 * the agent's, and the student chose to write over it.
	 */
	function write(
		id: string,
		text: string,
		before: string,
		approved = false
	): Promise<boolean> {
		const started = round
		const mine = ++written
		lastWrite.set(id, mine)
		const entry = unsaved.get(id)
		unsaved.set(id, {
			text,
			before,
			ours: [...(entry?.ours ?? []), text],
			// Only the latest choice: an earlier one does not approve the
			// agent's text coming back later.
			approved: approved ? [before] : entry?.approved ?? [],
		})
		// With none before it the write goes at once, so the answer closed
		// shows its text with no step between.
		const previous = queue.get(id)
		const run = previous
			? previous.then(() => send(id, text, started, mine, true))
			: send(id, text, started, mine, false)
		queue.set(id, run)
		run.finally(() => queue.get(id) === run && queue.delete(id))
		return run
	}

	async function send(
		id: string,
		text: string,
		started: number,
		mine: number,
		waited: boolean
	): Promise<boolean> {
		// Another document opened meanwhile: not sent, so not saved.
		if (round !== started) return false
		// Replaced while it waited by a later write, which carries the newer
		// text: nothing to send, and a text never sent explains nothing the
		// server shows.
		const current = () => round === started && lastWrite.get(id) === mine
		if (!current()) {
			withdraw(id, text)
			return true
		}
		const found = locate(id)
		// The write before it may have read back the agent's text: then this
		// one is not sent over it. It is kept, and its retry asks the student.
		const now = stored(id)
		const entry = unsaved.get(id)
		if (waited && now !== undefined && entry && !isOurs(entry, now)) {
			lastWrite.delete(id)
			if (editing.value !== id) failed.value = { ...failed.value, [id]: text }
			return false
		}
		let answer: Awaited<ReturnType<AnswerApi['setField']>> = null
		try {
			if (found)
				answer = found.row
					? await api.setCell(found.block.key, found.row, found.column, text)
					: await api.setField(found.block.key, found.column, text)
		} catch {
			// No answer: not saved, the same as a refusal.
		}
		const ok = answer !== null
		if (round !== started) return ok
		if (ok) confirm(id, text)
		if (!current()) return ok
		lastWrite.delete(id)
		if (ok) {
			unsaved.delete(id)
			settled.set(id, text)
			forget(id)
		}
		// The agent deleted the row meanwhile: the text has nowhere to show.
		// A newer draft dropped with it already is what the student last typed.
		else if (stored(id) === undefined && api.document.value) {
			if (dropped.value?.id !== id) dropped.value = { id, text }
		}
		// Opened again meanwhile, the answer holds the text in its draft.
		else if (editing.value !== id)
			failed.value = { ...failed.value, [id]: text }
		return ok
	}

	/** Drops one queued text, not the last one, from the answer's own. */
	function withdraw(id: string, text: string) {
		const without = (texts: string[], last: boolean) => {
			const i = texts.indexOf(text)
			const keep = last ? texts.length - 1 : texts.length
			return i >= 0 && i < keep ? texts.filter((_, j) => j !== i) : texts
		}
		const entry = unsaved.get(id)
		if (entry) unsaved.set(id, { ...entry, ours: without(entry.ours, true) })
		if (editing.value === id) own.value = without(own.value, false)
	}

	/**
	 * A write taken: its text is the one confirmed, and texts written before
	 * it no longer explain what the server shows. Opened again on it, the
	 * answer now starts from it: the old text put back is a change, and the
	 * agent's too.
	 */
	function confirm(id: string, text: string) {
		const after = (texts: string[]) => texts.slice(texts.indexOf(text) + 1)
		const entry = unsaved.get(id)
		if (entry)
			unsaved.set(id, { ...entry, before: text, ours: after(entry.ours) })
		if (editing.value === id && own.value.includes(text)) {
			base.value = text
			own.value = after(own.value)
		}
	}

	function openWith(id: string, text: string, opened: string) {
		forget(id)
		editing.value = id
		draft.value = text
		base.value = opened
		own.value = unsaved.get(id)?.ours ?? []
	}

	/**
	 * Opens an answer with `value` in its draft — what the page shows for it,
	 * `valueOf`. The one open before is saved first. When that one is in
	 * conflict with the agent it stays open and this one is not opened: the
	 * student has not chosen, and leaving must not write over the agent's
	 * text nor lose their own. False when the answer is not opened.
	 */
	function open(id: string, value: string): boolean {
		if (editing.value === id) return true
		if (editing.value !== null) {
			void save()
			if (editing.value !== null) return false
		}
		const now = stored(id)
		if (now === undefined) return false
		// After a write not confirmed, the value it was opened on is the text
		// last confirmed. With a write still waiting, the page shows the one
		// before it: the answer opens on the newest text instead.
		let entry = unsaved.get(id)
		// A refused text the student gave up, which the agent's text has
		// replaced since: nothing of theirs is left to measure against.
		const givenUp = entry && !lastWrite.has(id) && !(id in failed.value)
		if (givenUp && !isOurs(entry!, now)) {
			unsaved.delete(id)
			entry = undefined
		}
		const text = entry && lastWrite.has(id) ? entry.text : value
		openWith(id, text, entry?.before ?? now)
		return true
	}

	/**
	 * Closes the answer and writes it if the text differs from what it was
	 * opened on. In conflict with the agent nothing is written and the answer
	 * stays open. True when nothing needed writing or the write was taken;
	 * also when a later save of the answer replaced this one before it was
	 * sent — that save carries the text and reports for it.
	 */
	function save(): Promise<boolean> {
		const id = editing.value
		if (id === null) return Promise.resolve(true)
		if (stored(id) === undefined) {
			drop()
			return Promise.resolve(false)
		}
		if (conflict.value !== null) return Promise.resolve(false)
		const text = draft.value.trim()
		const same = unchanged(id)
		const opened = base.value
		close()
		return same ? Promise.resolve(true) : write(id, text, opened)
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
		// The write state stays: the page may still show a refused text as the
		// server's, and the next open must not take it as saved. Kept for the
		// undo too, in case that open drops it.
		const pending = lastWrite.has(id)
		const given = pending ? undefined : unsaved.get(id)
		close()
		if (!changed) return null
		return {
			// Answer ids do not name the document: an undo from the last one
			// would open its draft on the same answer of this one.
			undo: () => {
				if (round !== started || editing.value === id) return
				if (editing.value !== null) {
					void save()
					if (editing.value !== null) return
				}
				const now = stored(id)
				if (now === undefined) return
				if (given && !unsaved.has(id)) unsaved.set(id, given)
				// The write in flight at the cancel has been answered since, or
				// still is: measured as `open` measures, against what it left.
				const from = pending
					? unsaved.get(id)?.before ?? settled.get(id) ?? now
					: opened
				openWith(id, text, from)
			},
		}
	}

	/**
	 * The agent's version stays: it is on the page already, and the student's
	 * text not saved before it is given up. Not while a write of the student's
	 * is in flight: sent, it may still land over the agent's text, so the
	 * answer stays open until it is answered and the choice is made on what
	 * the server then holds. False then.
	 */
	function takeAgent(): boolean {
		const id = editing.value
		if (id !== null) {
			if (lastWrite.has(id)) return false
			unsaved.delete(id)
		}
		close()
		return true
	}

	/** The student's version is written over the agent's. */
	function keepMine(): Promise<boolean> {
		const id = editing.value
		if (id === null) return Promise.resolve(true)
		const text = draft.value.trim()
		const now = stored(id)
		if (now === undefined) {
			drop()
			return Promise.resolve(false)
		}
		// The server holds what the student keeps: the same as taking it.
		if (text === now.trim()) return Promise.resolve(takeAgent())
		close()
		return write(id, text, now, true)
	}

	/**
	 * Writes again the text a refused write left. When the agent has changed
	 * the answer since, nothing is written: the answer opens with the kept
	 * text and the agent's, for the student to choose, as `open` would.
	 */
	function retry(id: string): Promise<boolean> {
		const text = failed.value[id]
		if (text === undefined) return Promise.resolve(true)
		const now = stored(id)
		const entry = unsaved.get(id)
		if (now !== undefined && entry && !isOurs(entry, now)) {
			open(id, text)
			return Promise.resolve(false)
		}
		return write(id, text, entry?.before ?? now ?? '')
	}

	/** What the page shows for an answer: the student's unsaved text first. */
	const valueOf = (id: string, value: string): string =>
		failed.value[id] ?? value

	return {
		editing: editing as Readonly<Ref<string | null>>,
		draft,
		conflict,
		failed: failed as Readonly<Ref<Record<string, string>>>,
		dropped,
		open,
		save,
		cancel,
		takeAgent,
		keepMine,
		retry,
		valueOf,
	}
}
