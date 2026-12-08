import {
	computed,
	inject,
	onBeforeUnmount,
	onMounted,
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

export function useDocument(course: Ref<string>, artifact: Ref<string>) {
	const spaces = useSpace()
	const resource = createResource({
		url: 'lms_frappe_app.api.student.artifact',
		// The read is whitelisted for GET as well; it only reads.
		method: 'GET',
		makeParams: () => ({
			course: course.value,
			artifact: artifact.value,
			space: spaces.paramFor(course.value),
		}),
		auto: false,
	})

	// Read once the space is known: the document is the chosen space's, and a
	// read before that would show another space's and then swap
	// (learning-services#347). Again on every other document the route opens,
	// after any read in flight, so the last document's answer cannot land on
	// this one's page.
	watch(
		[course, artifact],
		() => {
			spaces.load().then(() => read())
		},
		{ immediate: true }
	)

	const answer = computed(
		() =>
			resource.data as ContractAnswer<DocumentData & { space?: string }> | null
	)
	// The space the read answered for. Writes and the download name it
	// back, so the page never reads one space's document and writes another's.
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
	const updatedAt = ref<Date | null>(null)
	// An agent's event that came during a write. It is not dropped: the
	// write's own read may have been answered before the agent's text, so the
	// page reads once more when the last write ends.
	let missed = false

	// One read at a time: frappe-ui puts each answer on screen as it lands, so
	// two reads in flight may land out of order and leave the older one there.
	// A read asked for meanwhile waits, and all such asks share one read after
	// it: starting later, that read sees all they wanted to see. It runs even
	// when the one before failed.
	let reading: Promise<unknown> | null = null
	let queued: Promise<unknown> | null = null
	function read(): Promise<unknown> {
		if (!reading) {
			reading = resource.reload().finally(() => (reading = null))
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

	// «Updated» only when the read finds the document changed: the event names
	// no author, and the echo of the page's own write finds what the write's
	// own read has brought already. `modified` as well as `version`: the first
	// save leaves the version at 0, it counts entries of the change log.
	const changeMark = () =>
		`${document.value?.version}|${document.value?.modified}`
	async function readAgain() {
		const before = changeMark()
		await read()
		if (changeMark() !== before) updatedAt.value = new Date()
	}

	// The last write's outcome, as the server gave it: the page says «saved»
	// only for a write the server took. Writes whose answers overlap are one
	// save to the student: a refusal among them stays in sight even when a
	// later one is taken. A write to the document the page has left is not
	// this document's news.
	const lastWrite = ref<{ ok: boolean; at: Date } | null>(null)
	let refusedMeanwhile = false
	// Writes to the open document still waiting for the server's answer; one
	// still going to the document left does not make this one's saves overlap.
	// Each document the page opens is a new round, even the same one again.
	let unanswered = 0
	let opened = 0
	watch([course, artifact], () => {
		opened++
		lastWrite.value = null
		refusedMeanwhile = false
		unanswered = 0
	})

	// The read back after a write, tried twice: it is also what takes a
	// refused edit off the screen. Its failure has been reported by the
	// resource already and does not fail the write, which the server has
	// answered; the next event or a return to the tab reads again.
	const readBack = () =>
		read()
			.catch(() => read())
			.catch(() => {})

	async function write(
		key: string,
		change: BlockWrite
	): Promise<WriteAnswer | null> {
		if (unanswered === 0) refusedMeanwhile = false
		unanswered++
		saving.value++
		const round = opened
		const settle = (ok: boolean) => {
			if (opened !== round) return
			unanswered--
			if (!ok) refusedMeanwhile = true
			lastWrite.value = { ok: ok && !refusedMeanwhile, at: new Date() }
		}
		try {
			let result: ContractAnswer<WriteAnswer> | undefined
			try {
				result = (await call('lms_frappe_app.api.student.update_artifact', {
					course: course.value,
					artifact: artifact.value,
					key,
					space: space.value,
					...change,
				})) as ContractAnswer<WriteAnswer>
			} catch (error) {
				settle(false)
				toast.error(__('Could not save'))
				await readBack()
				return null
			}
			settle(!!result?.ok)
			if (!result?.ok) {
				toast.error(result?.error?.message || __('Could not save'))
				await readBack()
				return null
			}
			await readBack()
			return result.data ?? null
		} finally {
			saving.value--
			if (saving.value === 0 && missed) {
				missed = false
				await readAgain().catch(() => {})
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

	const downloadUrl = (format: 'md' | 'xlsx') =>
		`/api/method/lms_frappe_app.www.artifacts.download?course=${encodeURIComponent(
			course.value
		)}&artifact=${encodeURIComponent(artifact.value)}&format=${format}${
			space.value ? `&space=${encodeURIComponent(space.value)}` : ''
		}`

	// Live: the agent writes to the document from the chat or over MCP, and
	// the open page reads it again without a reload (learning-services#348).
	// Back on the tab — in case the socket was down meanwhile.
	// The event carries no author, so the echo of the page's own write looks
	// the same as the agent's write and costs one more read: that is the price
	// of never missing what the agent wrote right after the student. During a
	// write the event is only noted; `write` reads again when it ends.
	const socket = inject<{
		on: (event: string, handler: (data: LiveEvent) => void) => void
		off: (event: string, handler: (data: LiveEvent) => void) => void
	} | null>('$socket', null)

	async function onUpdated(data: LiveEvent) {
		if (data?.course !== course.value || data?.artifact !== artifact.value)
			return
		if (saving.value > 0) {
			missed = true
			return
		}
		// A failed read has been reported by the resource already.
		await readAgain().catch(() => {})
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
		refusal,
		saving: computed(() => saving.value > 0),
		write,
		setCell,
		setField,
		addRow,
		deleteRow,
		clear,
		downloadUrl,
	}
}

export type DocumentApi = ReturnType<typeof useDocument>
