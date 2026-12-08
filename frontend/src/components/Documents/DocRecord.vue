<template>
	<div
		ref="root"
		:class="
			many
				? 'rounded-xl border border-outline-gray-2 bg-surface-base px-4 pb-3 pt-1 sm:px-5'
				: ''
		"
	>
		<template v-if="many">
			<div class="flex items-center gap-2.5">
				<h3 class="min-w-0 flex-1">
					<button
						ref="toggleButton"
						type="button"
						class="doc-record-toggle"
						:aria-expanded="open"
						:aria-controls="bodyId"
						@click="toggle"
					>
						<span
							class="doc-record-chevron lucide-chevron-right size-[18px] shrink-0 text-ink-gray-6"
							:class="{ 'is-open': open }"
							aria-hidden="true"
						/>
						<span
							class="doc-record-title min-w-0 break-words text-ink-gray-9"
							>{{ title }}</span
						>
					</button>
				</h3>
				<span
					v-if="missing.length"
					class="shrink-0 rounded-full bg-surface-amber-2 px-2 py-0.5 text-p-xs font-medium text-ink-amber-9"
					>{{ __('unanswered: {0}').format(missing.length) }}</span
				>
			</div>
			<p
				v-if="!open && summary"
				class="mb-1 line-clamp-2 text-p-sm text-ink-gray-6 sm:ms-7"
			>
				{{ summary }}
			</p>
		</template>

		<!-- Hidden rather than unmounted: an answer opened from elsewhere (the
			gaps panel) opens the card, and the answer, mounted, moves the focus
			into its field once the card shows. -->
		<div v-show="open" :id="bodyId" :class="many ? 'pt-1 sm:ps-7' : ''">
			<!-- A row on its way out takes no edits: a write racing the deletion
				could land after the row is gone, or miss «Return». -->
			<div :inert="removing || undefined" :class="{ 'opacity-60': removing }">
				<div
					v-for="(group, i) in groups"
					:key="group.name"
					:class="{ 'mt-5': i > 0 }"
				>
					<component
						:is="many ? 'h4' : 'h3'"
						v-if="headed && group.name && group.answers.some(shows)"
						class="mb-2.5 text-p-sm font-semibold text-ink-gray-8"
					>
						{{ group.name }}
					</component>
					<div :class="many ? 'doc-record-grid' : 'flex flex-col gap-5'">
						<DocAnswer
							v-for="answer in group.answers"
							:id="answer.id"
							:key="answer.id"
							:label="answer.label"
							:value="answer.value"
							:required="answer.required"
							:condition="answer.condition"
							:show-empty="showsEmpty"
							:is-new="false"
							:editor="editor"
							@discarded="(handle) => emit('discarded', handle)"
						/>
					</div>
				</div>

				<p
					v-if="!showsEmpty && missing.length"
					class="mt-3 flex flex-wrap items-center gap-x-1.5 text-p-sm text-ink-amber-9"
				>
					<span :id="gapId">{{ plural(missing.length, UNANSWERED_HERE) }}</span>
					<span aria-hidden="true">·</span>
					<!-- Named by its visible text, then the question it opens
						and its record (WCAG 2.5.3): they tell one «Answer» from
						another in a screen reader's list of buttons. -->
					<button
						:id="gapButtonId"
						ref="gapButton"
						type="button"
						class="doc-record-link text-ink-blue-7"
						:aria-labelledby="`${gapButtonId} ${gapQuestionId}`"
						:aria-describedby="gapId"
						@click="answerGap"
					>
						{{ __('Add an answer') }}
					</button>
					<span :id="gapQuestionId" class="sr-only">{{ gapName }}</span>
				</p>
			</div>

			<div v-if="many" class="mt-4 border-t border-outline-gray-1 pt-1.5">
				<button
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
import type { PluralForms } from '@/utils/plural'

/** «Без ответа 2 вопроса»: a record's gaps, at the start of its line. */
export const UNANSWERED_HERE: PluralForms = {
	one: '{0} question unanswered',
	few: '{0} questions unanswered [few]',
	many: '{0} questions unanswered [many]',
	other: '{0} questions unanswered',
}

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
import DocAnswer from '@/components/Documents/DocAnswer.vue'
import { answerId, type AnswerEditor } from '@/composables/useAnswerEditor'
import type { DocumentApi } from '@/composables/useDocument'
import {
	isBlank,
	isMany,
	isRequired,
	titleColumn,
	type DocBlock,
	type DocColumn,
} from '@/utils/documentTable'
import {
	missingOf,
	recordTitle,
	shortLabel,
	type DocRecord as RecordData,
} from '@/utils/documentView'
import { plural } from '@/utils/plural'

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
// With empty answers hidden, a record with gaps says so in one line, whose
// «Answer» opens the first gap through the editor. `DocAnswer` shows its
// answer while it is open whatever `showEmpty` says, so the page needs to do
// nothing for it: the field opens in place and takes the focus.

const props = withDefaults(
	defineProps<{
		block: DocBlock
		record: RecordData
		/** Empty answers show as «Add an answer»; otherwise they are hidden. */
		showEmpty: boolean
		editor: AnswerEditor
		api: Pick<DocumentApi, 'deleteRow'>
		/** The section's only record: a card that starts expanded. */
		alone?: boolean
	}>(),
	{ alone: false }
)

const emit = defineEmits<{
	/** Sent as the deletion goes out; see `RemovedRecord.deleted`. */
	removed: [entry: RemovedRecord]
	/** An answer's draft given up, passed on from `DocAnswer`. */
	discarded: [handle: { undo: () => boolean }]
}>()

interface Answer {
	id: string
	column: DocColumn
	label: string
	value: string
	required: boolean
	condition: string | null
}

const bodyId = useId()
const gapId = useId()
const gapButtonId = useId()
const gapQuestionId = useId()
const root = ref<HTMLElement | null>(null)
const toggleButton = ref<HTMLButtonElement | null>(null)
const gapButton = ref<HTMLButtonElement | null>(null)

const many = computed(() => isMany(props.block))
const values = computed(() => props.record.values)

/** A conditional answer's hint names its condition as the reader sees it. */
function conditionLabel(key: string): string {
	const column = props.block.columns.find((c) => c.key === key)
	return column ? shortLabel(column) : key
}

const answers = computed<Answer[]>(() =>
	props.block.columns.map((column) => {
		const required = isRequired(column, values.value)
		const rule = column.required
		return {
			id: answerId(props.block.key, props.record.id, column.key),
			column,
			label: column.title,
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
const ids = computed(() => new Set(answers.value.map((a) => a.id)))

// The course's groups, in the order their first answers come. One group, or
// none named, heads nothing (design §5.1).
const groups = computed(() => {
	const list: { name: string; answers: Answer[] }[] = []
	for (const answer of answers.value) {
		const name = answer.column.group?.trim() ?? ''
		let group = list.find((g) => g.name === name)
		if (!group) list.push((group = { name, answers: [] }))
		group.answers.push(answer)
	}
	return list
})
const headed = computed(() => groups.value.length > 1)

/**
 * Whether `DocAnswer` renders the answer, as it decides: a group heading
 * over no answers would read as a gap.
 */
const shows = (answer: Answer) =>
	showsEmpty.value ||
	props.editor.valueOf(answer.id, answer.value).trim() !== '' ||
	props.editor.editing.value === answer.id ||
	props.editor.isSaving(answer.id) ||
	isRefused(answer.id)

const missing = computed(() => missingOf(props.block, props.record))
const written = computed(() =>
	props.block.columns.some((c) => !isBlank(values.value[c.key]))
)
const title = computed(() => recordTitle(props.block, props.record))

// A record with nothing written has nothing to read: hidden, its empty
// answers would leave a card with no way to start it. It shows its questions,
// and goes on showing them while it is filled — the first answer saved writes
// the row at once, and the questions after it must not vanish under the
// student. They hide again once the card collapses: the student has left it.
// Opened again blank, it keeps them through its filling as before.
// A «one» never collapses, so its questions stay for as long as it is on the
// page.
const fresh = ref(!written.value)
// Emptied while open; emptied out of sight, it waits to be opened.
watch(written, (now) => {
	if (!now && open.value) fresh.value = true
})
const showsEmpty = computed(
	() => props.showEmpty || fresh.value || !written.value
)

// The title is in the heading already, so the line takes the next two.
const summary = computed(() => {
	const named = titleColumn(props.block.columns)?.key
	return props.block.columns
		.filter((c) => c.key !== named && !isBlank(values.value[c.key]))
		.slice(0, 2)
		.map((c) =>
			__('{0}: {1}').format(shortLabel(c), String(values.value[c.key]).trim())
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

// Opened again still blank, it is a new record being started once more.
watch(open, (shown) => {
	fresh.value = shown && (fresh.value || !written.value)
})

// A write refused shows its text and «Try again» in the card: one saved as
// the card collapsed must not be refused out of sight.
watch(refusedIds, (now, before) => {
	if (now.some((id) => !before.includes(id))) open.value = true
})

function toggle() {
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

// The first gap's question and the record it is in — a row's title, a «one»
// section's own: two records may miss the same question first.
const gapName = computed(() =>
	__('{0} — {1}').format(missing.value[0]?.title ?? '', title.value)
)

function answerGap() {
	const first = missing.value[0]
	if (first)
		props.editor.open(answerId(props.block.key, props.record.id, first.key))
}

// A gap opened from the line and closed empty goes from the page: the focus
// would fall to the top of it. It comes back to the line, or with no gap left,
// to the card's title. Only when it was inside the record as the answer
// closed: one closed by the student moving elsewhere leaves it there.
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
	() => {
		if (!returnFocus) return
		returnFocus = false
		const at = document.activeElement
		if (at && at !== document.body) return
		;(gapButton.value ?? toggleButton.value)?.focus()
	},
	{ flush: 'post' }
)

let alive = true
onBeforeUnmount(() => (alive = false))

const busy = () => answers.value.some((a) => props.editor.isSaving(a.id))

/** Resolves once none of the record's answers has a write in flight. */
function settled(): Promise<void> {
	if (!busy()) return Promise.resolve()
	return new Promise((resolve) => {
		const stop = watch(busy, (still) => {
			if (still) return
			stop()
			resolve()
		})
	})
}

const removing = ref(false)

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
	if (holds.value) void props.editor.save()
	// In conflict with the agent: the student chooses first.
	if (holds.value) return
	removing.value = true
	let gone = false
	// As the student clicked: a retry still in flight is waited for like any
	// write, and judged by how it ends.
	const refused = new Set(refusedIds())
	try {
		await settled()
		if (!alive) return
		// A write it waited for was refused: the card shows the text with its
		// «Try again», and the student decides with that in view.
		if (answers.value.some((a) => isRefused(a.id) && !refused.has(a.id))) return
		// One of its answers opened meanwhile, from outside the card (the gaps
		// panel): the student is writing in it.
		if (holds.value) return
		const entry = {
			title: title.value,
			values: Object.fromEntries(
				props.block.columns
					.filter((c) => !isBlank(values.value[c.key]))
					.map((c) => [c.key, String(values.value[c.key])])
			),
			deleted: props.api
				.deleteRow(props.block.key, props.record.id)
				.then((answer) => answer !== null)
				.catch(() => false),
		}
		emit('removed', entry)
		gone = await entry.deleted
	} finally {
		// Deleted, the row leaves with the read back. If that read failed,
		// the card stays until the next one, and still takes no edits.
		removing.value = gone
	}
}
</script>

<style scoped>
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
	font-size: 1.25rem;
	font-weight: 500;
	line-height: 1.3;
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

/* As many columns as fit at 240px; one on a phone (design §1, §9). */
.doc-record-grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr));
	gap: 1rem 1.75rem;
}

.doc-record-link {
	display: inline-flex;
	align-items: center;
	min-height: 2.5rem;
	border-radius: 0.25rem;
	font-weight: 500;
	text-decoration: underline;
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

.doc-record-toggle:focus-visible,
.doc-record-link:focus-visible,
.doc-record-delete:focus-visible {
	outline: 2px solid var(--outline-blue-6);
	outline-offset: 2px;
}
</style>
