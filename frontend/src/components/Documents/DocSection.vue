<template>
	<section
		:id="sectionAnchor(block.key)"
		class="doc-section"
		:aria-labelledby="headingId"
	>
		<div class="mb-5">
			<div class="mb-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
				<h2 :id="headingId" class="doc-section-title text-ink-gray-9">
					<span class="me-2.5 text-ink-gray-6">{{ number }}</span>
					{{ block.title }}
				</h2>
				<span
					v-if="state !== 'done'"
					class="rounded-full px-2 py-0.5 text-p-xs font-medium"
					:class="
						state === 'draft'
							? 'bg-surface-amber-2 text-ink-amber-9'
							: 'bg-surface-gray-2 text-ink-gray-7'
					"
					>{{ state === 'draft' ? __('draft') : __('empty') }}</span
				>
				<!-- Quiet, at the line's end, out of the heading: the title reads
					first. The sign alone on a phone, its name for a screen reader
					saying what the request is about. Not beside «Fill in with the
					agent», which is this section's request already. -->
				<button
					v-if="!offersFill"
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
			<p
				v-if="block.description"
				class="mb-1 max-w-[68ch] whitespace-pre-line text-p-base text-ink-gray-7"
			>
				{{ block.description }}
			</p>
			<p v-if="lesson" class="text-p-sm">
				<router-link
					:to="lesson.route"
					class="doc-section-lesson text-ink-gray-7"
				>
					{{ lessonLine }}
				</router-link>
			</p>
		</div>

		<!-- Not started: one quiet block rather than its empty questions. Only
			the next section offers both ways to start it; the rest, quietly, to
			start early (design §1). -->
		<div
			v-if="quiet"
			class="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-lg border border-dashed border-outline-gray-3 px-4 py-3.5"
		>
			<p class="min-w-[15rem] flex-1 text-p-base text-ink-gray-8">
				{{
					lesson
						? __('Filled in lesson {0} of the course.').format(
								String(lesson.number)
						  )
						: __('Nothing is written here yet.')
				}}
			</p>
			<div v-if="next" class="flex flex-wrap gap-2">
				<button
					type="button"
					class="doc-section-control bg-surface-blue-8 text-ink-blue-1 hover:bg-surface-blue-9"
					@click="fillWithAgent"
				>
					{{ __('Fill in with the agent') }}
				</button>
				<button
					type="button"
					class="doc-section-control border border-outline-gray-3 bg-surface-base text-ink-gray-9 hover:bg-surface-gray-2"
					:aria-disabled="busy || undefined"
					@click="start"
				>
					{{ __('By hand') }}
				</button>
			</div>
			<button
				v-else
				type="button"
				class="doc-section-link text-ink-blue-8 hover:text-ink-blue-9"
				:aria-disabled="busy || undefined"
				@click="start"
			>
				{{ __('Start early') }}
			</button>
		</div>

		<div v-else class="flex flex-col gap-3.5">
			<!-- A chain of one step says nothing its card does not. -->
			<ChainStrip
				v-if="steps.length > 1"
				:section="block.key"
				:heading="headingId"
				:steps="steps"
				@go="reach"
			/>
			<DocSearch
				v-if="many"
				v-model="search.query.value"
				:offered="search.offered.value"
				:count="search.count.value"
				:heading="headingId"
			/>
			<!-- Hidden rather than unmounted: a card keeps what is open in it,
				and one opened from elsewhere shows with its answer. -->
			<div
				v-for="record in records"
				:id="many ? recordAnchor(block.key, record.id) : undefined"
				:key="record.id"
				class="doc-section-record"
				:hidden="!search.shows(record.id) || undefined"
			>
				<DocRecord
					:ref="(card) => keep(record.id, card)"
					:block="block"
					:record="record"
					:show-empty="showEmpty"
					:editor="editor"
					:api="api"
					:alone="records.length === 1"
					:step="stepOf.get(record.id) ?? null"
					:groups="groups"
					:marked="marked"
					@removed="(entry) => onRemoved(record.id, entry)"
					@discarded="(handle) => emit('discarded', handle)"
					@ask="ask(record)"
				/>
			</div>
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
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import ChainStrip from '@/components/Documents/ChainStrip.vue'
import DocRecord from '@/components/Documents/DocRecord.vue'
import DocSearch from '@/components/Documents/DocSearch.vue'
import {
	answerId,
	parseAnswerId,
	type AnswerEditor,
} from '@/composables/useAnswerEditor'
import type { DocumentApi } from '@/composables/useDocument'
import { useRecordSearch } from '@/composables/useRecordSearch'
import { isMany, type DocBlock } from '@/utils/documentTable'
import {
	chainSteps,
	ONE_RECORD,
	questionGroups,
	recordAnchor,
	recordsOf,
	recordTitle,
	sectionAnchor,
	sectionState,
	type DocRecord as RecordData,
} from '@/utils/documentView'
import { reachAnchor } from '@/utils/reachAnchor'
import {
	askRequest,
	copyForAgent,
	fillRequest,
	type DocumentPlace,
} from '@/utils/agentRequest'

// One section of the course document (learning-services#920, design §1):
// its heading, what it is for, the lesson that fills it, then its records —
// a «one»'s answers, a «many»'s cards and «Add record».
//
// A section not started reads as one quiet block, «Filled in lesson N». The
// next one to fill (`next`, the page's `nextEmptySection`) offers «Fill in
// with the agent» — a request copied for the chat — and «By hand»; the others
// only «Start early». «By hand» and «Start early» are the same action, told
// apart by where the course is: at this section the hand is the plain
// alternative to the agent, ahead of it starting is a choice the page should
// not push. Either opens the section for writing — a «one» shows its blank
// questions, a «many» gets a record (or the blank one it has) — and opens the
// first question. With empty answers shown, a section not started shows its
// questions as every other does (the prototype's reading of the switch).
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
		/** The lesson that fills the section, as the page finds it in the course map. */
		lesson: { number: number; title: string; route: RouteLocationRaw } | null
		/** The lesson the student is on, by id. */
		currentLesson?: string | null
		/** The next section to fill: it offers the agent and the hand. */
		next: boolean
		showEmpty: boolean
		editor: AnswerEditor
		api: Pick<DocumentApi, 'addRow' | 'deleteRow' | 'showsOpened' | 'reads'>
		/** The ids of the answers the agent wrote since the student looked. */
		marked?: ReadonlySet<string>
	}>(),
	{ marked: () => new Set<string>() }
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
// One of its answers open (an undo brings one back after the switch went
// off), or a text of its refused: the section shows it, and stays open.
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
	() =>
		state.value === 'empty' &&
		!started.value &&
		!holding.value &&
		!props.showEmpty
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

const lessonLine = computed(() => {
	const lesson = props.lesson
	if (!lesson) return ''
	const line = __('Lesson {0} · “{1}”').format(
		String(lesson.number),
		lesson.title
	)
	const now = !!props.block.lesson && props.block.lesson === props.currentLesson
	return now ? __('Now in the course · {0}').format(line) : line
})

type Card = InstanceType<typeof DocRecord>
const cards = new Map<string, Card>()
function keep(id: string, card: unknown) {
	if (card) cards.set(id, card as Card)
	else cards.delete(id)
}
const addButton = ref<HTMLButtonElement | null>(null)

const firstColumn = () => props.block.columns[0]?.key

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
 * «By hand» and «Start early». The answer opened keeps the section open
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

/** The quiet block offers «Fill in with the agent»: the section's request. */
const offersFill = computed(() => quiet.value && props.next)

const sectionTarget = () => ({
	section: { key: props.block.key, title: props.block.title },
})

/** «Fill in with the agent»: the section filled a question at a time. */
function fillWithAgent() {
	void copyForAgent(fillRequest(props.place, sectionTarget()))
}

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
	if (!card || quiet.value) return false
	if (!search.shows(id)) search.clear()
	card.expand()
	return true
}
defineExpose({ reveal })

/** The chain of steps over the cards, for a section the course marks so. */
const steps = computed(() => chainSteps(props.block))
/** The questions' groups, the same in every card: worked out once here. */
const groups = computed(() => questionGroups(props.block.columns))
/** Each card's «Step N», by record id: worked out once for the section. */
const stepOf = computed(
	() => new Map(steps.value.map((step) => [step.id, step.number]))
)

/**
 * A step of the chain chosen: its card opens, and the reader goes to it with
 * the focus, as from the contents. A card gone meanwhile leads to the
 * section.
 */
async function reach(id: string) {
	reveal(id)
	await nextTick()
	reachAnchor(recordAnchor(props.block.key, id), {
		fallback: sectionAnchor(props.block.key),
	})
}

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

.doc-section-lesson {
	text-decoration: underline;
	text-decoration-color: var(--outline-gray-3);
	text-underline-offset: 3px;
}

.doc-section-lesson:hover {
	color: var(--ink-gray-9);
}

.doc-section-record {
	scroll-margin-top: 4.5rem;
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

.doc-section-link {
	display: inline-flex;
	align-items: center;
	min-height: 2.5rem;
	padding: 0 0.25rem;
	border-radius: 0.25rem;
	font-size: 0.875rem;
	font-weight: 500;
	text-decoration: underline;
	text-underline-offset: 3px;
}

.doc-section-control[aria-disabled='true'],
.doc-section-link[aria-disabled='true'] {
	cursor: progress;
}

.doc-section-lesson:focus-visible,
.doc-section-ask:focus-visible,
.doc-section-control:focus-visible,
.doc-section-link:focus-visible {
	outline: 2px solid var(--outline-blue-6);
	outline-offset: 2px;
}
</style>
