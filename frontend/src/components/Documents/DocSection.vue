<template>
	<section
		:id="sectionAnchor(block.key)"
		ref="root"
		class="doc-section"
		:aria-labelledby="headingId"
	>
		<div :class="{ 'mb-5': !folded }">
			<div class="mb-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
				<!-- Not started and not the next to fill: the heading alone, quiet,
					a way to start the section (design §1, learning-services#975). -->
				<h2
					:id="headingId"
					class="doc-section-title"
					:class="state === 'empty' ? 'text-ink-gray-6' : 'text-ink-gray-9'"
				>
					<button
						v-if="folded"
						ref="foldButton"
						type="button"
						class="doc-section-fold"
						:title="foldHint"
						:aria-describedby="foldId"
						:aria-disabled="busy || undefined"
						@click="start"
					>
						<span class="me-2.5">{{ number }}</span>
						{{ block.title }}
					</button>
					<template v-else>
						<span class="me-2.5 text-ink-gray-6">{{ number }}</span>
						{{ block.title }}
					</template>
				</h2>
				<span v-if="folded" :id="foldId" class="sr-only">{{ foldHint }}</span>
				<!-- Quiet, at the line's end, out of the heading: the title reads
					first. The sign alone on a phone, its name for a screen reader
					saying what the request is about. -->
				<button
					type="button"
					class="doc-section-ask text-ink-gray-7 hover:bg-surface-gray-2 hover:text-ink-gray-9"
					:aria-label="
						__('Ask the agent about the section “{0}”').format(block.title)
					"
					@click="ask()"
				>
					<span class="lucide-bot size-4 shrink-0" aria-hidden="true" />
					<span class="hidden sm:inline">{{ __('Ask the agent') }}</span>
				</button>
			</div>
			<!-- What the section is for: a hint, on the sheet when the student
				asks for the hints (learning-services#975). -->
			<p
				v-if="hints && block.description"
				data-testid="section-description"
				class="doc-section-description mb-1 max-w-[68ch] whitespace-pre-line text-ink-gray-7"
			>
				{{ block.description }}
			</p>
		</div>

		<!-- Closer on a phone, where a hairline parts the records. -->
		<div v-if="!folded" class="flex flex-col gap-1.5 sm:gap-3.5">
			<p
				v-if="many && !records.length"
				class="doc-section-none text-ink-gray-6"
			>
				{{ __('Nothing is written here yet.') }}
			</p>
			<DocSearch
				v-if="many"
				v-model="search.query.value"
				class="mb-2 sm:mb-0"
				:offered="search.offered.value"
				:count="search.count.value"
				:heading="headingId"
			/>
			<!-- Side by side on a wide sheet, a record a row (learning-services#975);
				cards on a phone, and for records of too many questions. Hidden
				rather than unmounted: a record keeps what is open in it, and one
				opened from elsewhere shows with its answer. -->
			<table
				v-if="table && records.length"
				class="doc-section-table"
				:aria-labelledby="headingId"
			>
				<thead :hidden="search.count.value === 0 || undefined">
					<tr>
						<th
							v-for="cell in table"
							:key="cell[0].key"
							scope="col"
							class="text-ink-gray-6"
						>
							{{ shortLabel(cell[0], block.columns) }}
						</th>
						<th scope="col" class="doc-section-actions">
							<span class="sr-only">{{ __('Actions with the record') }}</span>
						</th>
					</tr>
				</thead>
				<tbody>
					<DocRecord
						v-for="record in records"
						:id="recordAnchor(block.key, record.id)"
						:key="record.id"
						:ref="(row) => keep(record.id, row)"
						class="doc-section-record"
						:hidden="!search.shows(record.id) || undefined"
						:table="table"
						v-bind="recordProps(record)"
						@removed="(entry) => onRemoved(record.id, entry)"
						@discarded="(handle) => emit('discarded', handle)"
						@removing="(on) => hold(record.id, on)"
						@ask="ask(record)"
					/>
				</tbody>
			</table>
			<template v-else>
				<div
					v-for="record in records"
					:id="many ? recordAnchor(block.key, record.id) : undefined"
					:key="record.id"
					class="doc-section-record"
					:hidden="!search.shows(record.id) || undefined"
				>
					<DocRecord
						:ref="(card) => keep(record.id, card)"
						v-bind="recordProps(record)"
						@removed="(entry) => onRemoved(record.id, entry)"
						@discarded="(handle) => emit('discarded', handle)"
						@removing="(on) => hold(record.id, on)"
						@ask="ask(record)"
					/>
				</div>
			</template>
			<button
				v-if="many"
				ref="addButton"
				type="button"
				class="doc-section-control doc-section-add border border-dashed border-outline-gray-4 text-ink-gray-9 hover:bg-surface-gray-2"
				:aria-disabled="busy || undefined"
				@click="add"
			>
				<span class="lucide-plus size-4 shrink-0" aria-hidden="true" />
				{{ __('Add record') }}
			</button>
		</div>
	</section>
</template>

<script lang="ts">
import type { RemovedRecord } from '@/components/Documents/DocRecord.vue'

/**
 * A record deleted, as the section hands it to the page for its single
 * «Record “…” deleted · Return» toast (design §3.5).
 */
export interface SectionRemoved extends RemovedRecord {
	/** The section's key. */
	block: string
	/**
	 * «Return»: adds the record back as a new row with the same answers, then
	 * puts the focus on its card. Once only — a second call gets the first
	 * one's outcome, unless the server refused the row: the next call tries
	 * again, the values still here. False when the server did not take the deletion (there
	 * is nothing to return), refused the new row (its toast has said so), or
	 * the page has since opened another document or dropped the section: the
	 * row would land where the record never was. The page may still drop the
	 * toast on leaving; this only makes a late click harmless.
	 */
	restore: () => Promise<boolean>
	/**
	 * Whether a «Return» that failed may be tried: the row was refused, and
	 * the section is still the one the record was deleted from, in the
	 * document the page showed then.
	 */
	retryable: () => boolean
}
</script>

<script setup lang="ts">
import {
	computed,
	nextTick,
	onBeforeUnmount,
	onMounted,
	ref,
	useId,
	watch,
} from 'vue'
import { useResizeObserver } from '@vueuse/core'
import DocRecord from '@/components/Documents/DocRecord.vue'
import DocSearch from '@/components/Documents/DocSearch.vue'
import {
	answerId,
	parseAnswerId,
	type AnswerEditor,
} from '@/composables/useAnswerEditor'
import type { DocumentApi } from '@/composables/useDocument'
import { useRecordSearch } from '@/composables/useRecordSearch'
import { isMany, titleColumn, type DocBlock } from '@/utils/documentTable'
import {
	ONE_RECORD,
	questionGroups,
	recordAnchor,
	recordsOf,
	recordTitle,
	sectionAnchor,
	sectionState,
	shortLabel,
	stepNumbers,
	TABLE_WIDTH,
	tableColumns,
	type DocRecord as RecordData,
} from '@/utils/documentView'
import {
	askRequest,
	copyForAgent,
	type DocumentPlace,
} from '@/utils/agentRequest'

// One section of the course document (learning-services#920, design §1):
// its heading, what it is for, then its records —
// a «one»'s answers, a «many»'s cards and «Add record».
//
// A section not started is the next one to fill (`next`, the page's
// `nextEmptySection`) or another. The next one shows its questions at once,
// the first of them asking (`DocRecord`). Another folds to its heading,
// quiet: pressed, it opens for writing — a «one» shows its questions, a
// «many» gets a record (or the blank one it has) — and its first question
// opens (learning-services#975). The lesson that fills it is the contents'
// to say. What the section is for is a hint (`hints`).
//
// Once open on the page — written in, started, deleted from or returned to —
// the section stays open while it is there. A blank row leaves it empty to
// the server, and so does the last answer cleared, by the student or the
// agent: going quiet then would hide, under the student's hands, the record
// they just added, the «Add record» the focus is on, an answer open or a
// refused text with its «Try again».
//
// «Ask the agent», at the heading and on each card's title, copies a request
// about the section or the record with its address (`agentRequest`,
// learning-services#961); the student finishes it in the chat.

const props = withDefaults(
	defineProps<{
		block: DocBlock
		/** The section's place in the document, from 1. */
		number: number
		/** The document the section is in, for the requests to the agent. */
		place: DocumentPlace
		/** The next section to fill: it offers to start it. */
		next: boolean
		/** «Hints» on: the section says what it is for. */
		hints?: boolean
		editor: AnswerEditor
		api: Pick<DocumentApi, 'addRow' | 'deleteRow' | 'showsOpened' | 'reads'>
		/** The ids of the answers the agent wrote since the student looked. */
		marked?: ReadonlySet<string>
	}>(),
	{ marked: () => new Set<string>(), hints: false }
)

const emit = defineEmits<{
	/**
	 * A record deleted. The section moves the focus once its card leaves —
	 * to the next card, else the one before, else «Add record» — and the
	 * page offers `restore` as «Return».
	 */
	removed: [entry: SectionRemoved]
	/** An answer's draft given up, passed on from `DocAnswer`. */
	discarded: [handle: { undo: () => boolean }]
}>()

const headingId = useId()
const many = computed(() => isMany(props.block))
const state = computed(() => sectionState(props.block))
const records = computed(() => recordsOf(props.block))
// Over a long section's cards (learning-services#963). What takes the reader
// to a card or adds one clears it: the card must be in sight.
const search = useRecordSearch(() => props.block, props.editor)

const started = ref(false)
watch(
	state,
	(now) => {
		if (now !== 'empty') started.value = true
	},
	{ immediate: true }
)
// One of its answers open (an undo brings one back), or a text of its
// refused: the section shows it, and stays open.
const owns = (id: string) => parseAnswerId(id)?.block === props.block.key
const holding = computed(() => {
	const open = props.editor.editing.value
	return (
		(open !== null && owns(open)) ||
		Object.keys(props.editor.failed.value).some(owns)
	)
})
watch(
	holding,
	(now) => {
		if (now) started.value = true
	},
	{ immediate: true }
)
const quiet = computed(
	() => state.value === 'empty' && !started.value && !holding.value
)
/** Not started and not the next to fill: the heading alone. */
const folded = computed(() => quiet.value && !props.next)
const foldId = useId()
const foldHint = __('Start this section')
const root = ref<HTMLElement | null>(null)
const foldButton = ref<HTMLButtonElement | null>(null)

// The section's own width, not the window's: the contents take their side of
// it. Read as it mounts, so the first paint is the table already.
const width = ref(0)
onMounted(() => (width.value = root.value?.clientWidth ?? 0))
useResizeObserver(root, ([entry]) => {
	width.value = entry.contentRect.width
})
// The records being deleted: until they are gone or refused, the section
// keeps its layout. The record changes hands from a row to a card, and the
// one left would drop the deletion waiting for a write to land.
const leaving = ref<ReadonlySet<string>>(new Set())
function hold(id: string, on: boolean) {
	const next = new Set(leaving.value)
	if (on) next.add(id)
	else next.delete(id)
	leaving.value = next
}
const wide = ref(false)
watch(
	() =>
		records.value.some((r) => leaving.value.has(r.id))
			? wide.value
			: width.value >= TABLE_WIDTH,
	(now) => (wide.value = now)
)
/** The table's columns; null where the records show as cards. */
const table = computed(() => (wide.value ? tableColumns(props.block) : null))

// The control in focus goes with the row or the card it was in: the focus
// comes to the same answer in the new layout, or to its record. An answer
// open takes it into its field itself.
let heldRecord: string | null = null
let heldAnswer: string | null = null
watch(
	() => table.value === null,
	() => {
		const at = document.activeElement
		const anchor = at?.closest('.doc-section-record')?.id
		heldRecord =
			records.value.find((r) => recordAnchor(props.block.key, r.id) === anchor)
				?.id ?? null
		heldAnswer = at?.closest('.doc-answer-box')?.id ?? null
	},
	{ flush: 'pre' }
)
watch(
	() => table.value === null,
	() => {
		const record = heldRecord
		if (record === null || !focusLost()) return
		if (heldAnswer)
			document
				.getElementById(heldAnswer)
				?.querySelector<HTMLElement>('button.doc-answer')
				?.focus()
		// Out of sight in a card collapsed, or no answer: the record's title.
		if (focusLost()) cards.get(record)?.focus()
	},
	{ flush: 'post' }
)

// The section folds or unfolds under the student when the next one to fill
// moves — the agent wrote into a section further on, or this one's turn
// came. What the focus was on goes with the change: it comes to the folded
// heading, or to the first answer of the section opened, not to the top of
// the page.
let heldAtFold = false
watch(
	folded,
	() => {
		heldAtFold = !!root.value?.contains(document.activeElement)
	},
	{ flush: 'pre' }
)
watch(
	folded,
	(now) => {
		const held = heldAtFold
		heldAtFold = false
		if (!held || !focusLost()) return
		const target = now
			? foldButton.value
			: root.value?.querySelector<HTMLElement>(
					'button.doc-answer, .doc-section-add'
			  )
		target?.focus()
	},
	{ flush: 'post' }
)

// Each document the page opens is a new round: a row added or returned for
// the last one must not land in this one under the same section key —
// `useDocument` writes to whichever document is open by then.
let round = 0
watch(
	() => props.api.showsOpened.value,
	(shown) => {
		if (shown) return
		round++
		unread.value = []
		search.clear()
		leaving.value = new Set()
		// A row on its way to the last document holds nothing back here.
		adding.value = false
		addRun++
		// The page keeps its sections across documents (the route's view is
		// not keyed), and the same section keys recur from one course to the
		// next: opened in the last document is not opened in this one.
		started.value = false
	},
	{ flush: 'sync' }
)
// Once this document is read and the page has rendered it: what it has
// written opens its sections, as at mount.
watch(
	() => props.api.showsOpened.value,
	(shown) => {
		if (shown && (state.value !== 'empty' || holding.value))
			started.value = true
	},
	{ flush: 'post' }
)
let alive = true
onBeforeUnmount(() => (alive = false))
const still = (begun: number) => alive && round === begun

type Card = InstanceType<typeof DocRecord>
const cards = new Map<string, Card>()
function keep(id: string, card: unknown) {
	if (card) cards.set(id, card as Card)
	else cards.delete(id)
}
const addButton = ref<HTMLButtonElement | null>(null)

/** The first question to answer: the first one always required. */
const firstColumn = () => titleColumn(props.block.columns)?.key

/**
 * Opens the record's first question; the answer takes the focus itself.
 * False when the editor kept another answer open (in conflict with the
 * agent, the student has not chosen).
 */
function openFirst(record: string): boolean {
	const column = firstColumn()
	return (
		!!column && props.editor.open(answerId(props.block.key, record, column))
	)
}

// A row on its way: a second click would add a second blank row. So would
// one the server created that the page has not read yet (its read back
// failed): «Add record» waits for the next read, which brings the row — its
// first question opens then, or a returned card takes the focus, if the
// student is still where they were — or shows the agent deleted it meanwhile.
const adding = ref(false)
// Which add `adding` is for: one for the last document, ending late, must
// not clear the guard of one started since.
let addRun = 0
interface Unread {
	id: string
	from: Element | null
	editing: string | null
	/** What the row's arrival does: open its first question, focus its card. */
	then: (id: string) => void
	/** An added row holds «Add record» back; a returned one does not. */
	holds: boolean
}
const unread = ref<Unread[]>([])
const busy = computed(
	() => adding.value || unread.value.some((waited) => waited.holds)
)

const present = (id: string) => records.value.some((r) => r.id === id)

/** Neither another answer opened nor the focus taken elsewhere since. */
const stayed = (from: Element | null, editing: string | null) =>
	props.editor.editing.value === editing &&
	(document.activeElement === from || focusLost())

/** A new row; null if the server refused it or another document opened. */
async function addRecord(values: Record<string, string> = {}) {
	const begun = round
	const id = await props.api.addRow(props.block.key, values)
	if (!id || !still(begun)) return null
	started.value = true
	return id
}

/**
 * Adds a row and opens its first question — unless the student moved on
 * while the row was on its way: the new field must not take the keys from
 * under their typing.
 */
async function add() {
	if (busy.value) return
	// Nor while another answer is in conflict with the agent: the editor
	// would not open the new row, and it would wait blank on the page.
	if (props.editor.conflict.value !== null) return props.editor.toConflict()
	search.clear()
	adding.value = true
	const run = ++addRun
	const from = document.activeElement
	const editing = props.editor.editing.value
	try {
		const seen = props.api.reads.value
		const id = await addRecord()
		if (id)
			await arrived({ id, from, editing, then: openFirst, holds: true }, seen)
	} finally {
		if (run === addRun) adding.value = false
	}
}

/**
 * A row the server created: its action now if the row is on the page, else
 * once the next read brings it. A read back that failed puts no read on
 * screen (`seen`, `useDocument`'s `reads`); a read on screen without the row
 * found it deleted (by the agent), and there is nothing to wait for.
 */
async function arrived(row: Unread, seen: number) {
	if (!present(row.id) && props.api.reads.value !== seen) {
		// A read on screen without the row — or one whose block has yet to
		// reach this section: the counter moves in the store, the props with
		// the parent's render. Given that render, the row is either here or
		// deleted.
		await nextTick()
	}
	if (present(row.id)) {
		await nextTick()
		if (alive && stayed(row.from, row.editing)) row.then(row.id)
	} else if (props.api.reads.value === seen)
		unread.value = [...unread.value, row]
}

// The next read on screen has the row, or the agent deleted it meanwhile —
// either way, no more waiting. Not any change of the block: an optimistic
// write changes it too, and the row is no closer.
watch(
	() => props.api.reads.value,
	() => {
		const waited = unread.value
		unread.value = []
		for (const { id, from, editing, then } of waited)
			if (present(id) && stayed(from, editing)) then(id)
	},
	{ flush: 'post' }
)

/**
 * A folded section's heading pressed. The answer opened keeps the section open
 * (`holding`). One the editor does not open (another answer in conflict with
 * the agent) leaves the section as it was, the focus on the answer in
 * conflict; nor does `add` add a row then.
 */
async function start() {
	// A «many» not started may hold blank rows (added and left): the first
	// of them is started rather than another added after it.
	const first = many.value ? records.value[0]?.id : ONE_RECORD
	if (first === undefined) return add()
	if (!openFirst(first)) props.editor.toConflict()
}

const sectionTarget = () => ({
	section: { key: props.block.key, title: props.block.title },
})

/**
 * «Ask the agent» about the section, or about one of its cards: a row of a
 * «many» goes by its id and its title. A «one»'s answers are the section's.
 */
function ask(record?: RecordData) {
	const target =
		record && many.value
			? {
					...sectionTarget(),
					record: {
						id: record.id,
						title: recordTitle(props.block, record),
					},
			  }
			: sectionTarget()
	void copyForAgent(askRequest(props.place, target))
}

/** The focused element left the page, and the focus with it. */
const focusLost = () => {
	const at = document.activeElement
	return !at || at === document.body || !at.isConnected
}

function onRemoved(id: string, entry: RemovedRecord) {
	started.value = true
	// Its place as it was deleted, among the cards in sight: the row is gone
	// from the list by the time the deletion's answer comes.
	const inSight = () => records.value.filter((r) => search.shows(r.id))
	const at = inSight().findIndex((r) => r.id === id)
	const begun = round
	let restored: Promise<boolean> | null = null
	emit('removed', {
		...entry,
		block: props.block.key,
		restore: () => {
			// Where the student is as they click «Return»: the deletion may
			// still be on its way, and they may move on meanwhile.
			const from = document.activeElement
			const editing = props.editor.editing.value
			return (restored ??= entry.deleted
				.then((gone) =>
					gone && still(begun) ? restore(entry.values, from, editing) : false
				)
				.then((back) => {
					// Refused on the way back: the record is still to return.
					if (!back && still(begun)) restored = null
					return back
				}))
		},
		retryable: () => restored === null && still(begun),
	})
	const present = () => records.value.some((r) => r.id === id)
	// Once the card has left the page, if the focus went with it: moved
	// elsewhere by the student, it stays there. Nor after «Return»: the
	// restored card takes it, and a card focused here first would read to
	// `restore` as the student having moved on — so a return clicked waits
	// for its answer.
	const handOn = async () => {
		await nextTick()
		// The returned card takes the focus. A return that failed, or one
		// whose card a read has yet to bring, leaves it lost: handed on still.
		if (restored) await restored
		if (!still(begun) || !focusLost()) return
		const list = inSight()
		const index = at < 0 ? list.length : at
		const target = list[index] ?? list[index - 1]
		if (target) cards.get(target.id)?.focus()
		else addButton.value?.focus()
	}
	void entry.deleted.then((gone) => {
		if (!gone || !still(begun)) return
		if (!present()) return void handOn()
		// Its read back failed: the card stays, inert, the focus on its
		// «Delete record», until a later read takes it away.
		const stop = watch(present, (here) => {
			if (here) return
			stop()
			stoppers.delete(stop)
			void handOn()
		})
		stoppers.add(stop)
	})
}

/**
 * Opens the record's card for the page to scroll to: an address that names a
 * record (`#record-…`). False when the section shows no such card — not
 * started, or the record is gone — and the page goes to the section instead.
 * A card the search left out is in sight with the next render.
 */
function reveal(id: string): boolean {
	const card = cards.get(id)
	if (!card || folded.value) return false
	if (!search.shows(id)) search.clear()
	card.expand()
	return true
}
defineExpose({ reveal })

/** The questions' groups, the same in every card: worked out once here. */
const groups = computed(() => questionGroups(props.block.columns))
/** What a record is given, a row of the table or a card. */
const recordProps = (record: RecordData) => ({
	block: props.block,
	record,
	editor: props.editor,
	api: props.api,
	alone: records.value.length === 1,
	step: steps.value.get(record.id) ?? null,
	groups: groups.value,
	marked: props.marked,
	needle: search.needle.value,
	hints: props.hints,
})
/** Each card's «Step N», in a section the course marks as a chain. */
const steps = computed(() => stepNumbers(props.block))

// Waits for cards that outlived their deletion: none once the section goes.
const stoppers = new Set<() => void>()
onBeforeUnmount(() => stoppers.forEach((stop) => stop()))

/**
 * The focus goes to the restored card — unless the student moved on while
 * the row was on its way: a blur would save and close an answer half typed.
 */
async function restore(
	values: Record<string, string>,
	from: Element | null,
	editing: string | null
) {
	const seen = props.api.reads.value
	const id = await addRecord(values)
	if (!id) return false
	// What was typed in the search may not be in it: it is back in sight.
	search.keep(id)
	const focusCard = (row: string) => cards.get(row)?.focus()
	await arrived({ id, from, editing, then: focusCard, holds: false }, seen)
	return true
}
</script>

<style scoped>
/* The scroll margins clear the sticky header; DocOutline's band (its
   `BAND_TOP`) starts just below where they put a section. Change both. */
.doc-section {
	padding-top: 2.5rem;
	scroll-margin-top: 4.5rem;
}

.doc-section-title {
	font-family: 'Literata', Georgia, serif;
	font-size: 1.375rem;
	font-weight: 500;
	line-height: 1.75rem;
}

@media (max-width: 639px) {
	.doc-section {
		padding-top: 2rem;
	}

	.doc-section-title {
		font-size: 1.25rem;
		line-height: 1.625rem;
	}
}

.doc-section-description {
	font-family: 'Literata', Georgia, serif;
	font-size: 1rem;
	font-style: italic;
	line-height: 1.6;
}

/* A folded section's heading: a way in that reads as a heading. */
.doc-section-fold {
	border-radius: 0.25rem;
	text-align: start;
}

.doc-section-fold:not([aria-disabled='true']):hover {
	color: var(--ink-gray-9);
}

.doc-section-fold[aria-disabled='true'] {
	cursor: progress;
}

.doc-section-none {
	font-family: 'Literata', Georgia, serif;
	font-size: 1rem;
	font-style: italic;
	line-height: 1.6;
}

.doc-section-record {
	scroll-margin-top: 4.5rem;
}

/* Columns of one width: they stay put as an answer opens in one of them. */
.doc-section-table {
	width: 100%;
	table-layout: fixed;
	border-collapse: collapse;
	text-align: start;
}

.doc-section-table th {
	padding-block: 0 0.5rem;
	padding-inline: 0 0.875rem;
	border-bottom: 1px solid var(--outline-gray-3);
	font-size: 0.8125rem;
	font-weight: 500;
	line-height: 1.125rem;
	text-align: start;
	vertical-align: bottom;
	overflow-wrap: break-word;
}

.doc-section-table .doc-section-actions {
	width: 4rem;
	padding: 0;
}

.doc-section-control {
	display: inline-flex;
	gap: 0.375rem;
	align-items: center;
	min-height: 2.5rem;
	padding: 0 0.875rem;
	border-radius: 0.5rem;
	font-size: 0.875rem;
	font-weight: 500;
}

.doc-section-add {
	align-self: flex-start;
}

/* As tall as a touch wants, the heading's line kept: the margins take back
   what the button adds to it. */
.doc-section-ask {
	display: inline-flex;
	flex-shrink: 0;
	gap: 0.375rem;
	align-items: center;
	align-self: center;
	justify-content: center;
	min-width: 2.5rem;
	min-height: 2.5rem;
	margin-block: -0.375rem;
	margin-inline: auto -0.5rem;
	padding: 0 0.5rem;
	border-radius: 0.5rem;
	font-size: 0.875rem;
}

.doc-section-control[aria-disabled='true'] {
	cursor: progress;
}

.doc-section-fold:focus-visible,
.doc-section-ask:focus-visible,
.doc-section-control:focus-visible {
	outline: 2px solid var(--outline-blue-6);
	outline-offset: 2px;
}
</style>
