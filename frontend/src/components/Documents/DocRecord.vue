<template>
	<!-- A row of the section's table (learning-services#975): the same answers
		and the same record, laid out in cells. -->
	<tr v-if="cells" ref="root" class="doc-record-row">
		<td
			v-for="(cell, at) in cells"
			:key="cell[0].id"
			:inert="removing || undefined"
			:class="{ 'opacity-60': removing }"
		>
			<span
				v-if="step && !at"
				class="mb-0.5 block text-p-xs font-medium text-ink-gray-6"
				>{{ __('Step {0}').format(String(step)) }}</span
			>
			<div class="flex flex-col gap-1.5">
				<DocAnswer
					v-for="(answer, i) in cell"
					:id="answer.id"
					:key="answer.id"
					:class="{ 'is-title': !at && !i }"
					:cell="i ? 'named' : 'headed'"
					:label="answer.label"
					:question="answer.column.title"
					:value="answer.value"
					:required="answer.required"
					:condition="answer.condition"
					:empty="answer.empty"
					:skippable="answer.skippable"
					:is-new="marked.has(answer.id)"
					:editor="editor"
					@discarded="(handle) => emit('discarded', handle)"
					@next="openNext(answer.id)"
				/>
			</div>
		</td>
		<td class="doc-record-actions">
			<button
				type="button"
				class="doc-record-tool text-ink-gray-6 hover:bg-surface-gray-2 hover:text-ink-gray-9"
				:aria-label="__('Ask the agent about the record “{0}”').format(title)"
				:title="__('Ask the agent')"
				@click="emit('ask')"
			>
				<span class="lucide-bot size-4" aria-hidden="true" />
			</button>
			<button
				ref="deleteButton"
				type="button"
				class="doc-record-tool text-ink-gray-6 hover:bg-surface-gray-2 hover:text-ink-gray-9"
				:aria-label="__('Delete the record “{0}”').format(title)"
				:title="__('Delete record')"
				:aria-disabled="removing || undefined"
				@mousedown.prevent
				@click="remove"
			>
				<span class="lucide-trash-2 size-4" aria-hidden="true" />
			</button>
		</td>
	</tr>
	<div
		v-else
		ref="root"
		:class="many ? 'doc-record-card border-outline-gray-2 bg-surface-base' : ''"
	>
		<template v-if="many">
			<!-- On a phone the chips go up into a line over the title, with a
				chain's «Step N»: the title keeps the width up to the agent's
				sign. From 640px they sit beside the title. -->
			<div class="doc-record-head">
				<h3 class="doc-record-heading">
					<button
						ref="toggleButton"
						type="button"
						class="doc-record-toggle"
						:aria-expanded="open"
						:aria-controls="bodyId"
						:aria-describedby="newHidden ? newId : undefined"
						:aria-disabled="removing || undefined"
						@click="toggle"
					>
						<span
							class="doc-record-chevron lucide-chevron-right size-[18px] shrink-0 text-ink-gray-6"
							:class="{ 'is-open': open }"
							aria-hidden="true"
						/>
						<span class="flex min-w-0 flex-col">
							<!-- A chain's record says its place first (design §1); the
								comma parts the words for a screen reader. Moved to the
								chips' line on a phone, it is still the title's word. -->
							<span
								v-if="step"
								class="doc-record-step text-p-xs font-medium text-ink-gray-6"
								:class="{ 'doc-record-step-moved': chipped }"
								>{{ __('Step {0}').format(String(step)) }}</span
							><span v-if="step" class="sr-only">, </span>
							<span
								class="doc-record-title min-w-0 break-words text-ink-gray-9"
								>{{ title }}</span
							>
						</span>
					</button>
				</h3>
				<span v-if="chipped" class="doc-record-over">
					<span
						v-if="step"
						class="doc-record-over-step text-p-xs font-medium text-ink-gray-6"
						aria-hidden="true"
						>{{ __('Step {0}').format(String(step)) }}</span
					>
					<!-- The agent's new answers out of sight in the collapsed card:
						its title says so, to the eye and to the title's button. -->
					<span
						v-if="newHidden"
						:id="newId"
						class="shrink-0 whitespace-nowrap rounded-full bg-surface-blue-2 px-2 py-0.5 text-p-xs font-medium text-ink-blue-9"
						data-testid="record-new"
						>{{ __('new from the agent') }}</span
					>
					<span
						v-if="gapsHidden"
						class="shrink-0 whitespace-nowrap rounded-full bg-surface-amber-2 px-2 py-0.5 text-p-xs font-medium text-ink-amber-9"
						>{{ __('unanswered: {0}').format(missing.length) }}</span
					>
				</span>
				<!-- The section's «Ask the agent» for this record: the sign alone,
					quiet, so a phone's line keeps its room for the title; its name
					says which record it asks about. -->
				<button
					type="button"
					class="doc-record-ask text-ink-gray-6 hover:bg-surface-gray-2 hover:text-ink-gray-9"
					:aria-label="__('Ask the agent about the record “{0}”').format(title)"
					:title="__('Ask the agent')"
					@click="emit('ask')"
				>
					<span class="lucide-bot size-4" aria-hidden="true" />
				</button>
			</div>
			<p
				v-if="!open && summary"
				class="mb-1 line-clamp-2 text-p-sm text-ink-gray-6 sm:ms-7"
			>
				{{ summary }}
			</p>
		</template>

		<!-- Hidden rather than unmounted: an answer opened from elsewhere (the
			page's «In short») opens the card, and the answer, mounted, moves the
			focus into its field once the card shows. `hidden`, not `v-show`: the
			attribute goes with the render, `v-show` after the answer has tried
			to focus a field still hidden. -->
		<div
			:id="bodyId"
			:hidden="!open || undefined"
			:class="many ? 'pt-3 sm:ps-7 sm:pt-1' : ''"
		>
			<!-- A row on its way out takes no edits: a write racing the deletion
				could land after the row is gone, or miss «Return». -->
			<div :inert="removing || undefined" :class="{ 'opacity-60': removing }">
				<!-- A run shows its answers, the empty ones as the record says
					(`empty`); the optional ones left empty are offered in one line
					after them, under the run's name when none of it shows. The
					answers stay mounted, as the body's do, for one opened from
					elsewhere to show and take the focus. -->
				<div class="flex flex-col gap-5">
					<div v-for="run in runs" :key="run.key" class="doc-record-group">
						<!-- A card's groups sit under its h3; a «one»'s, with no
							record heading, under the section's h2. -->
						<component
							:is="many ? 'h4' : 'h3'"
							v-if="run.group && run.shown"
							class="mb-2.5 text-p-sm font-semibold text-ink-gray-8"
						>
							{{ run.group }}
						</component>
						<div :class="many ? 'doc-record-grid' : 'doc-record-list'">
							<DocAnswer
								v-for="answer in run.answers"
								:id="answer.id"
								:key="answer.id"
								:class="{ 'doc-record-pair': paired.has(answer.id) }"
								:label="answer.label"
								:question="answer.column.title"
								:value="answer.value"
								:required="answer.required"
								:condition="answer.condition"
								:empty="answer.empty"
								:skippable="answer.skippable"
								:is-new="marked.has(answer.id)"
								:editor="editor"
								@discarded="(handle) => emit('discarded', handle)"
							/>
						</div>
						<!-- «Ещё можно записать: Вид сбоя · …»: each a way into its
							answer, the question its hint. -->
						<p
							v-if="run.offered.length"
							class="doc-record-more text-p-sm text-ink-gray-6"
							:class="{ 'mt-3': run.shown }"
						>
							{{ offerLead(run) }}
							<template v-for="(answer, i) in run.offered" :key="answer.id">
								<span v-if="i" aria-hidden="true"> · </span>
								<button
									type="button"
									class="doc-record-chip text-ink-blue-8 hover:text-ink-blue-9"
									:data-offer="answerBoxId(answer.id)"
									:title="answer.column.title"
									@click="offer(answer)"
								>
									{{ answer.label }}
								</button>
							</template>
						</p>
					</div>
				</div>
			</div>

			<div
				v-if="many"
				class="mt-2 border-outline-gray-1 sm:mt-4 sm:border-t sm:pt-1.5"
			>
				<button
					ref="deleteButton"
					type="button"
					class="doc-record-delete text-ink-gray-7 hover:bg-surface-gray-2"
					:aria-disabled="removing || undefined"
					@mousedown.prevent
					@click="remove"
				>
					{{ __('Delete record') }}
				</button>
			</div>
		</div>
	</div>
</template>

<script lang="ts">
/**
 * A record deleted, for the page's «Record “…” deleted · Return» (design
 * §3.5). Returning is `api.addRow(block, values)`: a new row with the same
 * answers, not the deletion put off.
 */
export interface RemovedRecord {
	title: string
	/** The record's written answers by column key, as `addRow` takes them. */
	values: Record<string, string>
	/**
	 * Whether the server took the deletion. The row leaves the page with the
	 * read back, and the card with it, before this resolves: the card cannot
	 * wait to tell. Offer «Return» only on true; on false the row is still
	 * there and the refusal has had its toast.
	 */
	deleted: Promise<boolean>
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'
import DocAnswer, { type EmptyMode } from '@/components/Documents/DocAnswer.vue'
import {
	answerBoxId,
	answerId,
	type AnswerEditor,
} from '@/composables/useAnswerEditor'
import type { DocumentApi } from '@/composables/useDocument'
import {
	isBlank,
	isMany,
	isMissing,
	isRequired,
	titleColumn,
	type DocBlock,
	type DocColumn,
} from '@/utils/documentTable'
import {
	matchedAnswer,
	missingOf,
	pairedAnswers,
	promptOf,
	questionGroups,
	recordTitle,
	runIn,
	shortLabel,
	type DocRecord as RecordData,
	type QuestionGroup,
} from '@/utils/documentView'

// One record of the course document (learning-services#920, design §1): a
// row of a «many» section as a card that collapses, or the fields of a «one»
// as a column of answers. The answers are `DocAnswer`s on the page's editor.
//
// Expanded at first: a card with gaps (it needs the student), a blank one
// (just added, to be filled), the section's only one, one with a refused
// write (its «Try again» must show); the rest start collapsed to their title
// and two answers, so a section of many records reads as a list. Collapsing
// is this card's own state; opening one of its answers from elsewhere
// expands it.
//
// A record reads as what is written in it, on a sheet rather than a form
// (learning-services#975): the first required answer left empty asks its
// question, the other required ones name themselves only, and the optional
// ones left empty are offered in a line after them, «You can also write:
// …». With the hints on, every empty answer asks its question, the optional
// ones saying they can be skipped. Each opens in place through the editor.

const props = withDefaults(
	defineProps<{
		block: DocBlock
		record: RecordData
		editor: AnswerEditor
		api: Pick<DocumentApi, 'deleteRow'>
		/** The section's only record: a card that starts expanded. */
		alone?: boolean
		/** The section's `questionGroups`, when it has them worked out. */
		groups?: QuestionGroup[]
		/**
		 * Its place in a section the course marks as a chain, from 1 (the
		 * section's `stepNumbers`); null in any other.
		 */
		step?: number | null
		/** The ids of the answers the agent wrote since the student looked. */
		marked?: ReadonlySet<string>
		/** What the section's search looks for (`searchText`); empty for nothing. */
		needle?: string
		/** «Hints» on: every empty answer asks its question. */
		hints?: boolean
		/**
		 * The columns of the section's table (`tableColumns`), when it shows
		 * one: the record is its row then, not a card.
		 */
		table?: DocColumn[][] | null
	}>(),
	{
		alone: false,
		step: null,
		marked: () => new Set<string>(),
		needle: '',
		hints: false,
		table: null,
	}
)

const emit = defineEmits<{
	/**
	 * Sent as the deletion goes out; see `RemovedRecord.deleted`. The focus
	 * stays on «Delete record» until the card leaves the page; then it is the
	 * section's to move — to the next card, else the one before, else «Add …»
	 * — and after «Return», onto the restored card (its `focus()`).
	 */
	removed: [entry: RemovedRecord]
	/** An answer's draft given up, passed on from `DocAnswer`. */
	discarded: [handle: { undo: () => boolean }]
	/** «Ask the agent» about this record: the section copies the request. */
	ask: []
	/**
	 * The deletion on its way, or refused: the section keeps the record as it
	 * is laid out meanwhile, a remount would drop the deletion half way.
	 */
	removing: [on: boolean]
}>()

interface Answer {
	id: string
	column: DocColumn
	label: string
	value: string
	required: boolean
	condition: string | null
	empty: EmptyMode
	skippable: boolean
}

const bodyId = useId()
const newId = useId()
const root = ref<HTMLElement | null>(null)
const toggleButton = ref<HTMLButtonElement | null>(null)
const deleteButton = ref<HTMLButtonElement | null>(null)

const focusLost = () => {
	const at = document.activeElement
	return !at || at === document.body
}

const many = computed(() => isMany(props.block))
const values = computed(() => props.record.values)

/** A conditional answer's hint names its condition as the reader sees it. */
function conditionLabel(key: string): string {
	const column = props.block.columns.find((c) => c.key === key)
	return column ? shortLabel(column, props.block.columns) : key
}

// The first required answer left empty is the one to answer next: it asks
// its question. Counted in a blank row too, which `missingOf` leaves out.
const nextGap = computed(() =>
	props.block.columns.find((column) => isMissing(column, values.value))
)

function emptyMode(column: DocColumn, required: boolean): EmptyMode {
	if (props.hints) return 'ask'
	if (props.table) return 'blank'
	if (!required) return 'hidden'
	return column === nextGap.value ? 'ask' : 'name'
}

const answers = computed<Answer[]>(() =>
	props.block.columns.map((column) => {
		const required = isRequired(column, values.value)
		const rule = column.required
		return {
			empty: emptyMode(column, required),
			skippable: props.hints && !required,
			id: answerId(props.block.key, props.record.id, column.key),
			column,
			label: shortLabel(column, props.block.columns),
			value: String(values.value[column.key] ?? ''),
			required,
			// Only a condition that fired is named: an answer not required
			// now carries no hint.
			condition:
				required && typeof rule === 'object'
					? conditionLabel(rule.if_column)
					: null,
		}
	})
)
/** The answers by the table's cells; null for a card. */
const cells = computed(
	() =>
		props.table
			?.map((columns) => {
				const keys = new Set(columns.map((c) => c.key))
				return answers.value.filter((a) => keys.has(a.column.key))
			})
			.filter((cell) => cell.length) ?? null
)

/**
 * Enter in a cell: the row's next answer opens, the one left being saved.
 * After the last one, or when the next has a write in flight, it only saves.
 */
function openNext(id: string) {
	const at = answers.value.findIndex((a) => a.id === id)
	const next = answers.value[at + 1]
	if (next && props.editor.open(next.id)) return
	if (props.editor.conflict.value !== null) props.editor.toConflict()
	else void props.editor.save()
}

const ids = computed(() => new Set(answers.value.map((a) => a.id)))
// Collapsed, the card hides its answers' marks: its title carries one.
const newHidden = computed(
	() =>
		many.value &&
		!open.value &&
		answers.value.some((a) => props.marked.has(a.id))
)

/** The gaps out of sight in the collapsed card: its title counts them. */
const gapsHidden = computed(
	() => many.value && !open.value && missing.value.length > 0
)

/** The title's chips: the agent's news out of sight, the gaps. */
const chipped = computed(() => newHidden.value || gapsHidden.value)

// The course's groups as runs of neighbours, in column order; fewer than two
// groups head nothing (design §5.1, `questionGroups`). The section works
// them out once for all its cards; the card joins its answers to them.
const grouped = computed(() => {
	const byKey = new Map(answers.value.map((a) => [a.column.key, a]))
	// Groups handed down for other columns (the block changed under them)
	// join only what this card has; a run left with nothing goes.
	return (props.groups ?? questionGroups(props.block.columns)).flatMap(
		(run) => {
			const list = run.columns.flatMap((c) => {
				const answer = byKey.get(c.key)
				return answer ? [answer] : []
			})
			// Keyed by its first answer: a run keeps its answers mounted when
			// the runs before it change.
			return list.length
				? [{ key: list[0].id, group: run.group, answers: list }]
				: []
		}
	)
})

/**
 * Whether `DocAnswer` renders the answer, by the editor's rule it renders
 * by: a group heading over no answers would read as a gap.
 */
const shows = (answer: Answer) =>
	props.editor.shows(answer.id, answer.value, answer.empty !== 'hidden')

const missing = computed(() => missingOf(props.block, props.record))
const written = computed(() =>
	props.block.columns.some((c) => !isBlank(values.value[c.key]))
)
const title = computed(() => recordTitle(props.block, props.record))

/** Each run with whether any of its answers shows, and the ones it offers. */
const runs = computed(() =>
	grouped.value.map((run) => ({
		...run,
		shown: run.answers.some(shows),
		offered: run.answers.filter((a) => !shows(a)),
	}))
)

/** What the line of offered answers starts with. */
function offerLead(run: { group: string | null; shown: boolean }): string {
	if (run.shown) return __('You can also write:')
	return run.group ? `${run.group}:` : __('You can write:')
}

/** An offered answer opens in place, or the one in conflict takes the student. */
function offer(answer: Answer) {
	if (!props.editor.open(answer.id)) props.editor.toConflict()
}

/** The line's way into an answer it offers, while it offers it. */
const offerOf = (id: string) =>
	root.value?.querySelector<HTMLElement>(`[data-offer="${answerBoxId(id)}"]`)

// A card's short answers in pairs, the rest across the card
// (`pairedAnswers`). Counted among the answers that show, a hidden one
// taking no place in the grid; by what the answer shows — its label and its
// text, or its question while empty — not the draft being typed, so the
// card does not reflow under the student's hands. A «one» sets its answers
// in one column.
function shownText(answer: Answer): string {
	const text = props.editor.valueOf(answer.id, answer.value)
	if (text.trim()) return `${runIn(answer.label)} ${text}`
	if (answer.empty === 'name') return answer.label
	const prompt = promptOf(answer.label, answer.column.title)
	return prompt.rest ? `${runIn(prompt.head)} ${prompt.rest}` : prompt.head
}

const paired = computed(() => {
	const set = new Set<string>()
	if (!many.value) return set
	for (const run of runs.value) {
		const shown = run.answers.filter(shows)
		const pairs = pairedAnswers(shown.map(shownText))
		shown.forEach((a, i) => pairs[i] && set.add(a.id))
	}
	return set
})

// The title is in the heading already, so the line takes the next two.
// Found by a search for a text its title does not have, the card says where
// it is instead: otherwise nothing on it would tell why it was found.
const summary = computed(() => {
	const found = matchedAnswer(props.block, props.record, props.needle)
	if (found) return __('{0}: {1}').format(found.label, found.excerpt)
	const named = titleColumn(props.block.columns)?.key
	return props.block.columns
		.filter((c) => c.key !== named && !isBlank(values.value[c.key]))
		.slice(0, 2)
		.map((c) =>
			__('{0}: {1}').format(
				shortLabel(c, props.block.columns),
				String(values.value[c.key]).trim()
			)
		)
		.join(' · ')
})

const isRefused = (id: string) => id in props.editor.failed.value
// Refused and settled: a retry in flight keeps its answer in `failed`, and
// ends refused again or written.
const refusedIds = () =>
	answers.value
		.map((a) => a.id)
		.filter((id) => isRefused(id) && !props.editor.isSaving(id))

/** One of this record's answers is open in the editor. */
const holds = computed(() => {
	const id = props.editor.editing.value
	return id !== null && ids.value.has(id)
})

const open = ref(
	!many.value ||
		!!props.table ||
		props.alone ||
		!written.value ||
		missing.value.length > 0 ||
		refusedIds().length > 0 ||
		holds.value
)

// Before the page renders: the card shows as the answer's field mounts, so
// the field can take the focus.
watch(holds, (held) => {
	if (held) open.value = true
})

// A write refused shows its text and «Try again» in the card: one saved as
// the card collapsed must not be refused out of sight.
watch(refusedIds, (now, before) => {
	if (now.some((id) => !before.includes(id))) open.value = true
})

function toggle() {
	// A card on its way out stays as it is: its answers take no edits, and
	// collapsed it would hide what «Return» brings back.
	if (removing.value) return
	if (!open.value) {
		open.value = true
		return
	}
	// Collapsed, an open answer would keep its draft out of sight: it is
	// saved first. In conflict with the agent it stays open for the choice,
	// and so does the card.
	if (holds.value) void props.editor.save()
	if (!holds.value) open.value = false
}

/** Onto an answer that shows, closed: its button. */
function focusAnswer(id: string) {
	document
		.getElementById(answerBoxId(id))
		?.querySelector<HTMLElement>('button')
		?.focus()
}

// An answer closed from inside takes the focus back itself, while it is on
// the page. One that goes with it — an optional answer opened from the line
// and closed empty — would leave the focus at the top of the page: it comes
// back to the answer's place in the line, or failing that, to the card's
// title. On a card being deleted
// it stays on «Delete record», the control the student pressed: the answers
// are inert. Only when it was inside the record as the answer closed: one
// closed by the student moving elsewhere leaves it there.
let returnFocus = false
watch(
	() => props.editor.editing.value,
	(now, before) => {
		returnFocus =
			now === null &&
			before !== null &&
			ids.value.has(before) &&
			!!root.value?.contains(document.activeElement)
	},
	{ flush: 'sync' }
)
watch(
	() => props.editor.editing.value,
	(_now, before) => {
		if (!returnFocus) return
		returnFocus = false
		if (removing.value) {
			if (focusLost()) deleteButton.value?.focus()
			return
		}
		const closed = answers.value.find((a) => a.id === before)
		// Still on the page, the answer takes it back itself; with the card
		// collapsed it is hidden, and the title takes it.
		if (closed && shows(closed) && open.value) return
		if (!focusLost()) return
		const line = open.value && before ? offerOf(before) : null
		;(line ?? toggleButton.value)?.focus()
	},
	{ flush: 'post' }
)

// An answer can leave the page with no answer closing: emptied and saved,
// it shows while its write is in flight, the focus back on it, and goes
// once the write lands. The focus would go with it to the top of the page:
// it comes to the answer's place in the line of offered ones, or failing
// that, to the card's title (a «one»'s first control). Only when the focus was in the record as the answers
// changed: a reader with nothing focused, the agent's write hiding an
// answer, is not moved.
//
// The other way round, an answer the agent writes may take away the control
// in focus — its place in the line of offered ones: the focus goes to the
// answer that came in its stead.
const shownIds = computed(() =>
	answers.value.filter((a) => shows(a) && open.value).map((a) => a.id)
)
let heldInside = false
// The offer the focus was on, by its answer's box id: of several answers
// that come at once, the focus goes to that one's.
let heldOffer: string | null = null
watch(
	shownIds,
	() => {
		heldInside = !!root.value?.contains(document.activeElement)
		heldOffer =
			(document.activeElement as HTMLElement | null)?.dataset?.offer ?? null
	},
	{ flush: 'pre' }
)
watch(
	shownIds,
	(now, before) => {
		const held = heldInside
		const offered = heldOffer
		heldInside = false
		heldOffer = null
		if (!held || !focusLost() || removing.value) return
		if (!before.some((id) => !now.includes(id))) {
			const fresh = now.filter((id) => !before.includes(id))
			const came = fresh.find((id) => answerBoxId(id) === offered) ?? fresh[0]
			// One opened takes the focus into its field itself.
			if (!came || came === props.editor.editing.value) return
			focusAnswer(came)
			if (focusLost()) focus()
			return
		}
		const gone = before.find((id) => !now.includes(id))
		const line = open.value && gone ? offerOf(gone) : null
		if (line) line.focus()
		else focus()
	},
	{ flush: 'post' }
)

/**
 * For the section to hand the focus on, after a deletion or a «Return»: the
 * card's title, or a «one»'s first control.
 */
function focus() {
	const target =
		toggleButton.value ??
		root.value?.querySelector<HTMLElement>('button, textarea')
	target?.focus()
}
/**
 * For the page to open a card its address leads to (`#record-…`): the
 * reader came for what is inside. A card on its way out stays as it is.
 */
function expand() {
	if (!removing.value) open.value = true
}
defineExpose({ focus, expand })

let alive = true
onBeforeUnmount(() => (alive = false))

const removing = ref(false)
watch(removing, (on) => emit('removing', on), { flush: 'sync' })

/**
 * Deletes the row at once, with no question asked: the page offers «Return»
 * for 8 seconds instead (design §3.5). An answer of the record open in the
 * editor is saved first, and its write, like any in flight, lands before the
 * deletion goes: a write racing it could reach the server after the row is
 * gone and come back refused. So «Return» also brings back what was just
 * typed; if that write is refused, the row stays.
 */
async function remove() {
	if (removing.value) return
	if (holds.value) {
		// In conflict with the agent: the student chooses first.
		if (props.editor.conflict.value !== null) return
		void props.editor.save()
		// Still open with no conflict: the document is not read (a refused
		// read), and the draft waits for it. So does the deletion; the
		// header says the document could not be loaded.
		if (holds.value) return
	}
	removing.value = true
	let gone = false
	// As the student clicked: a retry still in flight is waited for like any
	// write, and judged by how it ends.
	const refused = new Set(refusedIds())
	try {
		await props.editor.settle(ids.value)
		if (!alive) return
		// A write it waited for was refused: the card shows the text with its
		// «Try again», and the student decides with that in view.
		if (answers.value.some((a) => isRefused(a.id) && !refused.has(a.id))) return
		// One of its answers opened meanwhile, from outside the card (the
		// page's «In short»): the student is writing in it.
		if (holds.value) return
		// What the student sees, a refused text included: «Return» brings
		// back the record as it was on the page.
		const shownValues = answers.value
			.map((a): [string, string] => [
				a.column.key,
				props.editor.valueOf(a.id, a.value),
			])
			.filter(([, text]) => !isBlank(text))
		// Deleted by the student, its refused texts go with it rather than
		// being handed over as lost to the agent; back if the server refuses.
		// While the request is out, a refused answer shows the server's text
		// without «Not saved»: the card is inert and faded for that time, and
		// if the deletion is refused, the texts and their «Try again» come
		// back with it.
		const end = props.editor.forget(ids.value)
		const entry = {
			title: title.value,
			values: Object.fromEntries(shownValues),
			deleted: props.api
				.deleteRow(props.block.key, props.record.id)
				.then((answer) => answer !== null)
				.catch(() => false),
		}
		emit('removed', entry)
		gone = await entry.deleted
		end(gone)
	} finally {
		// Deleted, the row leaves with the read back. If that read failed,
		// the card stays until the next one, and still takes no edits.
		removing.value = gone
	}
}
</script>

<style scoped>
/* On a phone, a run of records under hairlines, their text as wide as the
   page's: a box with its padding took 34px off a line of some 350, and an
   answer in it read in lines of fewer than 36 characters (#963). A card
   with its frame from 640px. */
.doc-record-card {
	padding-block: 0.25rem 0.5rem;
	border-top-width: 1px;
}

@media (min-width: 640px) {
	.doc-record-card {
		padding: 0.25rem 1.25rem 0.75rem;
		border-width: 1px;
		border-radius: 0.75rem;
	}
}

.doc-record-toggle {
	display: flex;
	gap: 0.625rem;
	align-items: center;
	width: 100%;
	min-height: 2.75rem;
	border-radius: 0.375rem;
	text-align: start;
}

.doc-record-title {
	font-family: 'Literata', Georgia, serif;
	font-size: 1.0625rem;
	font-weight: 560;
	line-height: 1.4;
}

/* The title, its chips and «Ask the agent». On a phone the chips are a
   line over the title, from where the title's text starts (past the
   chevron), and a chain's «Step N» moves up with them; from 640px they sit
   between the title and the agent's sign. */
.doc-record-head {
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto;
	grid-template-areas: 'over over' 'title ask';
	column-gap: 0.625rem;
	align-items: center;
}

.doc-record-heading {
	grid-area: title;
	min-width: 0;
}

.doc-record-over {
	display: flex;
	flex-wrap: wrap;
	grid-area: over;
	gap: 0.25rem 0.375rem;
	align-items: center;
	margin: 0.5rem 0 -0.375rem;
	padding-inline-start: 1.75rem;
}

@media (max-width: 639px) {
	.doc-record-step-moved {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border-width: 0;
	}
}

@media (min-width: 640px) {
	.doc-record-head {
		grid-template-columns: minmax(0, 1fr) auto auto;
		grid-template-areas: 'title over ask';
	}

	.doc-record-over {
		flex-wrap: nowrap;
		margin: 0;
		padding: 0;
	}

	.doc-record-over-step {
		display: none;
	}
}

.doc-record-ask {
	grid-area: ask;
	display: inline-flex;
	flex-shrink: 0;
	align-items: center;
	justify-content: center;
	width: 2.5rem;
	height: 2.5rem;
	margin-inline-end: -0.5rem;
	border-radius: 0.5rem;
}

.doc-record-chevron {
	transition: transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.doc-record-chevron.is-open {
	transform: rotate(90deg);
}

@media (prefers-reduced-motion: reduce) {
	.doc-record-chevron {
		transition: none;
	}
}

/* A «one»'s answers in a column, a card's in two at most: short answers
   in pairs, every other across the card (`paired`). One column where half
   the card would be under 15rem — a phone (design §1, §9). */
.doc-record-list {
	display: flex;
	flex-direction: column;
	gap: 1rem;
}

.doc-record-grid {
	display: grid;
	grid-template-columns: repeat(
		auto-fit,
		minmax(min(100%, max(15rem, calc((100% - 1.75rem) / 2))), 1fr)
	);
	gap: 1rem 1.75rem;
}

.doc-record-grid > :not(.doc-record-pair) {
	grid-column: 1 / -1;
}

@media (min-width: 640px) {
	.doc-record-list,
	.doc-record-grid {
		row-gap: 1.25rem;
	}
}

/* The line of answers one can also write: a phrase of the sheet, its
   answers links in it. A button stays a block in the line however it is
   displayed: a long label wraps inside its own box, read from the start. */
.doc-record-more {
	line-height: 1.75rem;
}

.doc-record-chip {
	max-width: 100%;
	padding: 0.375rem 0.125rem;
	border-radius: 0.25rem;
	line-height: 1.25rem;
	text-align: start;
	text-decoration: underline;
	text-decoration-color: var(--outline-gray-3);
	text-underline-offset: 3px;
}

.doc-record-delete {
	min-height: 2.5rem;
	padding: 0 0.5rem;
	margin-inline-start: -0.5rem;
	border-radius: 0.5rem;
	font-size: 0.8125rem;
}

.doc-record-delete[aria-disabled='true'] {
	cursor: progress;
}

/* A row of the table: hairlines between the rows, no box around a cell. */
.doc-record-row > td {
	padding-block: 0.625rem;
	padding-inline: 0 0.875rem;
	border-bottom: 1px solid var(--outline-gray-1);
	vertical-align: top;
}

.doc-record-row > .doc-record-actions {
	padding-inline-end: 0;
	white-space: nowrap;
}

.doc-record-tool {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 2rem;
	height: 2rem;
	margin-top: -0.25rem;
	border-radius: 0.375rem;
}

.doc-record-tool[aria-disabled='true'] {
	cursor: progress;
}

.doc-record-tool:focus-visible,
.doc-record-toggle:focus-visible,
.doc-record-ask:focus-visible,
.doc-record-chip:focus-visible,
.doc-record-delete:focus-visible {
	outline: 2px solid var(--outline-blue-6);
	outline-offset: 2px;
}
</style>
