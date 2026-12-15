import {
	computed,
	inject,
	onBeforeUnmount,
	onMounted,
	readonly,
	ref,
	watch,
	type Ref,
} from 'vue'
import { call, createResource, toast } from 'frappe-ui'
import {
	isMany,
	type DocBlock,
	type DocumentData,
	type DocRow,
	type EmptyCell,
} from '@/utils/documentTable'
import { useSpace } from '@/stores/space'
// @ts-expect-error stores/session.js has no type declarations yet
import { sessionStore } from '@/stores/session'
import type { ContractAnswer } from '@/utils/postForm'

/**
 * A course document: read with `artifact`, written with `update_artifact` —
 * the same method the student's agent writes with; the page has no path of
 * its own (learning-services#331).
 *
 * A write answers with the fill counts, not the document, so the document is
 * read again after it: what each block still lacks is the server's to
 * compute. A cell changes on screen at once and goes back if the server
 * refuses.
 */

interface WriteAnswer {
	blocks_total: number
	blocks_filled: number
	created: string[]
	empty_cells: EmptyCell[]
}

interface LiveEvent {
	course: string
	artifact: string
	/**
	 * Who wrote: `agent` over the student's token (MCP, the web chat), `site`
	 * any other write — the student's own, from this tab or another
	 * (learning-services#953). An older server sends none.
	 */
	source?: 'agent' | 'site' | string
}

/**
 * What `update_artifact` takes for a block (learning-services#515): `rows`
 * and `delete_rows` for a `many` block, `fields` for a `one`, or `clear`.
 * A row without `id` is a new one; its ID comes from the server.
 */
export interface BlockWrite {
	clear?: boolean
	rows?: Record<string, string>[]
	delete_rows?: string[]
	fields?: Record<string, string>
}

/**
 * `named`, when given and set, is the space the page's address names (a link
 * the agent sent back, learning-services#961): the document is read there,
 * whatever the switcher says. Otherwise the space is chosen as everywhere.
 */
export function useDocument(
	course: Ref<string>,
	artifact: Ref<string>,
	named?: Ref<string | undefined>
) {
	const spaces = useSpace()
	const session = sessionStore()
	const resource = createResource({
		url: 'lms_frappe_app.api.student.artifact',
		// The read is whitelisted for GET as well; it only reads.
		method: 'GET',
		makeParams: () => ({
			course: course.value,
			artifact: artifact.value,
			space: named?.value || spaces.paramFor(course.value),
		}),
		auto: false,
		// Without it a failed read is silent: the page keeps what it showed,
		// which after a write may be text the server refused.
		onError: () => toast.error(__('Could not load the document')),
	})

	// Read once the space is known: the document is the chosen space's, and a
	// read before that would show another space's and then swap
	// (learning-services#347). Again on every other document the route opens,
	// after any read in flight, so the last document's answer cannot land on
	// this one's page. A failed read has had its toast from `onError`.
	watch(
		[course, artifact, () => named?.value],
		() => {
			spaces
				.load()
				.then(() => read())
				.catch(() => {})
		},
		{ immediate: true }
	)

	// Each document the page opens is a new generation, even the same one
	// opened again. The page is not remounted when the route opens another
	// document, so until the opened one is read the resource still holds the
	// last one: shown under the new route, its blocks would be edited and the
	// edits written to the opened document. Nothing is shown until the data
	// is a read made for the document opened.
	const generation = ref(0)
	const shownGeneration = ref(0)
	const showsOpened = computed(() => shownGeneration.value === generation.value)
	const answer = computed(() =>
		showsOpened.value
			? (resource.data as ContractAnswer<
					DocumentData & { space?: string }
			  > | null)
			: null
	)
	// The space the read answered for. Writes name it back, so the page
	// never reads one space's document and writes another's.
	const space = computed(() =>
		answer.value?.ok ? answer.value.data?.space : undefined
	)
	const document = computed<DocumentData | null>(() =>
		answer.value?.ok ? answer.value.data ?? null : null
	)
	const refusal = computed(() =>
		answer.value && !answer.value.ok ? answer.value.error ?? null : null
	)
	const saving = ref(0)
	// Reads of the opened document put on screen. A change of the document
	// alone does not tell a read: an optimistic write changes it too. A write
	// whose read back failed leaves this as it was, and the page knows its
	// answer (a new row's id) is not on screen yet.
	const reads = ref(0)
	const updatedAt = ref<Date | null>(null)
	// An agent's event that came during a write. It is not dropped: the
	// write's own read may have been answered before the agent's text, so the
	// page reads once more when the last write ends. `missedAgent`: one of
	// those events may have been the agent's, and the read after says so.
	let missed = false
	let missedAgent = false

	// One read at a time: frappe-ui puts each answer on screen as it lands, so
	// two reads in flight may land out of order and leave the older one there.
	// A read asked for meanwhile waits, and all such asks share one read after
	// it: starting later, that read sees all they wanted to see. It runs even
	// when the one before failed. Waiting rather than aborting the read in
	// flight: every caller awaits a read that started after its own write was
	// answered, and an aborted read resolves early with the old data, so a
	// write's read back would end before its text is on screen. The price: a
	// read that hangs holds the later ones, and «Saving…» with them.
	let reading: Promise<unknown> | null = null
	let queued: Promise<unknown> | null = null
	function read(): Promise<unknown> {
		// A guest is shown the sign-in prompt; the read is for students only,
		// and its refusal would only raise a toast.
		if (!session.isLoggedIn) return Promise.resolve()
		if (!reading) {
			const started = generation.value
			reading = resource
				.reload()
				.then(
					(data) => {
						if (generation.value === started) {
							shownGeneration.value = started
							// frappe-ui resolves an aborted read with old data (resources.js:127): an abort() would count.
							reads.value++
						}
						return data
					},
					(error) => {
						// The opened document could not be read: shown as missing,
						// not as the last one, which the resource has kept.
						if (
							generation.value === started &&
							shownGeneration.value !== started
						) {
							resource.setData(null)
							shownGeneration.value = started
						}
						throw error
					}
				)
				.finally(() => (reading = null))
			return reading
		}
		if (!queued)
			queued = reading
				.catch(() => {})
				.then(() => {
					queued = null
					return read()
				})
		return queued
	}

	// «Updated» only when the read finds the document changed: the echo of
	// the page's own write finds what the write's own read has brought
	// already. `modified` as well as `version`: the first save leaves the
	// version at 0, it counts entries of the change log. Not at all for a
	// read the site's own write asked for (`announce` false): the student's
	// write from another tab is not the agent's (learning-services#953).
	const changeMark = () =>
		`${document.value?.version}|${document.value?.modified}`
	async function readAgain(announce = true) {
		const round = generation.value
		const before = changeMark()
		await read()
		// A read of the document the page has left compares two documents.
		if (announce && generation.value === round && changeMark() !== before)
			updatedAt.value = new Date()
	}

	// The last write's own answer: the page says «saved» only for a write the
	// server took. A write to the document the page has left is not this
	// document's news.
	const lastWrite = ref<{ ok: boolean; at: Date } | null>(null)
	// Writes that overlap, from «Saving…» until it goes, are one save to the
	// student: if any of them was refused, the header says «Not saved» even
	// when a later one is taken. The refusal's toast is easy to miss, and its
	// read back may fail too and leave the refused text on screen. The next
	// save starts clean.
	let burstFailed = false
	// A new document starts with no news from the last one: no save outcome, no
	// event noted for after a write, no «updated» compared across documents.
	// Synchronous, so the generation changes exactly with the route. Apart
	// from the read above: a route that changes the course and the document
	// at once fires a synchronous watcher twice, and the read would go twice.
	// Another space named is another document.
	watch(
		[course, artifact, () => named?.value],
		() => {
			generation.value++
			lastWrite.value = null
			updatedAt.value = null
			missed = false
			missedAgent = false
			burstFailed = false
		},
		{ flush: 'sync' }
	)

	// The read back after a write. Its failure has had its toast from
	// `onError` and does not fail the write, which the server has answered;
	// the next event or a return to the tab reads again.
	const readBack = () => read().catch(() => {})
	// After a refusal the read back is also what takes the refused text,
	// shown at once, off the screen: it is worth one more try.
	const rollBack = () =>
		read()
			.catch(() => read())
			.catch(() => {})

	async function write(
		key: string,
		change: BlockWrite
	): Promise<WriteAnswer | null> {
		// Until the opened document is read, any editor still on screen is the
		// last document's: leaving, it saves what it held (a blur as it goes),
		// and that would land in the opened document under the same keys.
		if (!showsOpened.value) return null
		if (saving.value === 0) burstFailed = false
		saving.value++
		const round = generation.value
		try {
			let result: ContractAnswer<WriteAnswer> | null = null
			try {
				result = (await call('lms_frappe_app.api.student.update_artifact', {
					course: course.value,
					artifact: artifact.value,
					key,
					space: space.value,
					...change,
				})) as ContractAnswer<WriteAnswer>
			} catch {
				// No answer: not saved, the same as a refusal.
			}
			if (generation.value === round) {
				if (!result?.ok) burstFailed = true
				lastWrite.value = { ok: !burstFailed, at: new Date() }
			}
			if (!result?.ok) {
				toast.error(result?.error?.message || __('Could not save'))
				await rollBack()
				return null
			}
			await readBack()
			return result.data ?? null
		} finally {
			saving.value--
			if (saving.value === 0 && missed) {
				const announce = missedAgent
				missed = false
				missedAgent = false
				await readAgain(announce).catch(() => {})
			}
		}
	}

	const blockOf = (key: string): DocBlock | undefined =>
		document.value?.blocks.find((b) => b.key === key)

	/**
	 * One cell of a `many` block: shown at once, written, read back. An empty
	 * value clears the cell.
	 */
	function setCell(block: string, row: DocRow, column: string, value: string) {
		const target = blockOf(block)
		const local =
			target && isMany(target)
				? target.items.find((r) => r.id === row.id)
				: undefined
		if (local) local[column] = value
		return write(block, { rows: [{ id: row.id, [column]: value }] })
	}

	/** One field of a `one` block; an empty value clears it. */
	function setField(block: string, key: string, value: string) {
		const target = blockOf(block)
		if (target && !isMany(target))
			target.values = { ...target.values, [key]: value }
		return write(block, { fields: { [key]: value } })
	}

	async function addRow(block: string, values: Record<string, string> = {}) {
		const answer = await write(block, { rows: [values] })
		return answer?.created?.[0] ?? null
	}

	function deleteRow(block: string, id: string) {
		return write(block, { delete_rows: [id] })
	}

	/** Every row of a `many` block, every field of a `one`. */
	function clear(block: string) {
		return write(block, { clear: true })
	}

	// Live: the agent writes to the document from the chat or over MCP, and
	// the open page reads it again without a reload (learning-services#348).
	// Back on the tab — in case the socket was down meanwhile.
	// The echo of the page's own write costs one more read: that is the price
	// of never missing what the agent wrote right after the student. The
	// event's `source` says who wrote: only the agent's write, or an event
	// that does not say, is told as «The agent wrote». During a write the
	// event is only noted; `write` reads again when it ends.
	const socket = inject<{
		on: (event: string, handler: (data: LiveEvent) => void) => void
		off: (event: string, handler: (data: LiveEvent) => void) => void
	} | null>('$socket', null)

	async function onUpdated(data: LiveEvent) {
		if (data?.course !== course.value || data?.artifact !== artifact.value)
			return
		const byAgent = data.source !== 'site'
		if (saving.value > 0) {
			missed = true
			missedAgent ||= byAgent
			return
		}
		// A failed read has had its toast from `onError`.
		await readAgain(byAgent).catch(() => {})
	}
	function onVisible() {
		if (window.document.visibilityState === 'visible' && saving.value === 0)
			read().catch(() => {})
	}
	onMounted(() => {
		socket?.on('artifact_updated', onUpdated)
		window.document.addEventListener('visibilitychange', onVisible)
	})
	onBeforeUnmount(() => {
		socket?.off('artifact_updated', onUpdated)
		window.document.removeEventListener('visibilitychange', onVisible)
	})

	return {
		resource,
		space,
		document,
		updatedAt,
		lastWrite,
		showsOpened,
		/** How many reads of the opened document are on screen. */
		reads: readonly(reads),
		refusal,
		saving: computed(() => saving.value > 0),
		/**
		 * Reads the document again, after any read in flight: what the
		 * server holds now, the agent's writes the socket has not told of
		 * included. Fails when the read does (its toast is `onError`'s).
		 */
		reread: () => readAgain(),
		/** The same read, never told as «The agent wrote». */
		refresh: () => readAgain(false),
		write,
		setCell,
		setField,
		addRow,
		deleteRow,
		clear,
	}
}

export type DocumentApi = ReturnType<typeof useDocument>
