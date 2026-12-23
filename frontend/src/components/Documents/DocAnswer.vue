<template>
	<div
		v-if="visible"
		:id="answerBoxId(id)"
		ref="root"
		class="doc-answer-box"
		:class="{ 'is-cell': cell }"
	>
		<!-- Open, the field is labelled by the question it answers, in full;
			read, the label starts the answer's paragraph (learning-services#975). -->
		<p
			v-if="editing"
			:id="labelId"
			class="doc-answer-label mb-1 text-ink-gray-7"
		>
			{{ question }}
		</p>
		<span
			v-if="isNew"
			:id="newId"
			class="mb-1 inline-block rounded-full bg-surface-blue-2 px-2 py-0.5 text-p-xs font-medium text-ink-blue-9"
			>{{ __('new from the agent') }}</span
		>
		<span
			v-if="clarify && !editing"
			:id="clarifyId"
			class="mb-1 inline-flex items-center gap-1 rounded-full bg-surface-amber-2 px-2 py-0.5 text-p-xs font-medium text-ink-amber-9"
			:class="{ 'ms-1': isNew }"
			><span class="lucide-flag size-3 shrink-0" aria-hidden="true" />{{
				__('to clarify')
			}}</span
		>
		<!-- For a screen reader, what an empty or open answer is asked for. -->
		<span
			v-if="required && !(filled && !editing)"
			:id="noteId"
			class="sr-only"
			>{{ note }}</span
		>
		<span
			v-if="empty !== 'ask' && !filled && !editing"
			:id="questionId"
			class="sr-only"
			>{{ question }}</span
		>

		<!-- The keys work from the field and from each of its buttons. -->
		<div v-if="editing" ref="field" @focusout="onFocusOut" @keydown="onKeydown">
			<textarea
				:id="answerFieldId(id)"
				ref="input"
				v-model="draft"
				class="doc-answer-serif doc-answer-text doc-answer-field text-ink-gray-9"
				:rows="rows"
				:maxlength="MAX_TEXT"
				:aria-labelledby="labelId"
				:aria-describedby="required ? noteId : undefined"
				:aria-required="required || undefined"
			/>

			<div
				v-if="conflict !== null"
				role="alert"
				class="mt-2.5 rounded-lg bg-surface-amber-1 px-3.5 py-3"
			>
				<p class="mb-1.5 text-p-sm font-semibold text-ink-amber-9">
					{{ __('While you were writing, the agent changed this answer') }}
				</p>
				<p
					class="doc-answer-serif doc-answer-quote mb-2.5 whitespace-pre-line break-words text-ink-gray-8"
				>
					{{ conflict }}
				</p>
				<div class="flex flex-wrap gap-2">
					<button
						type="button"
						class="doc-answer-control border border-outline-amber-3 bg-surface-base text-ink-amber-9 hover:bg-surface-amber-2"
						@mousedown.prevent
						@click="editor.takeAgent()"
					>
						{{ __("Take the agent's version") }}
					</button>
					<button
						type="button"
						class="doc-answer-control bg-surface-blue-8 text-ink-blue-1 hover:bg-surface-blue-9"
						@mousedown.prevent
						@click="editor.keepMine()"
					>
						{{ __('Keep mine') }}
					</button>
				</div>
			</div>

			<div
				v-else
				class="mt-2 flex flex-wrap items-center gap-y-2"
				:class="cell ? 'gap-x-1' : 'gap-x-3'"
			>
				<button
					type="button"
					class="doc-answer-control bg-surface-blue-8 text-ink-blue-1 hover:bg-surface-blue-9"
					@mousedown.prevent
					@click="editor.save()"
				>
					{{ __('Save') }}
				</button>
				<button
					type="button"
					class="doc-answer-control text-ink-gray-7 hover:bg-surface-gray-2"
					@mousedown.prevent
					@click="discard"
				>
					{{ __('Discard') }}
				</button>
				<!-- Keys are for a keyboard; a phone has neither Ctrl nor Esc. A
					cell has no room for the line. -->
				<span v-if="!cell" class="hidden text-p-xs text-ink-gray-6 sm:inline">{{
					__('Saved when you leave the field · Ctrl+Enter to save')
				}}</span>
			</div>
		</div>

		<button
			v-else-if="filled"
			ref="answer"
			type="button"
			class="doc-answer doc-answer-serif doc-answer-text text-ink-gray-9"
			:class="{ 'is-saving': saving, 'is-clarify': clarify }"
			:aria-describedby="describedBy"
			:aria-disabled="saving || undefined"
			@click="start"
		>
			<span class="min-w-0 flex-1 whitespace-pre-line break-words"
				><span v-if="cell === 'headed'" class="sr-only">{{ lead }}</span
				><span v-else class="doc-answer-runin">{{ lead }}</span
				>{{ shown }}</span
			>
			<span v-if="saving" class="doc-answer-mark font-sans">{{
				__('Saving…')
			}}</span>
		</button>

		<!-- Empty: the next one to answer asks its question, the others name
			themselves only (the record's `empty`), the question then a hint
			on hover and for a screen reader. -->
		<button
			v-else
			ref="answer"
			type="button"
			class="doc-answer doc-answer-serif doc-answer-text doc-answer-prompt"
			:class="{
				'is-pending': empty !== 'ask',
				'is-blank': empty === 'blank',
				'is-saving': saving,
			}"
			:title="empty === 'ask' ? undefined : question"
			:aria-describedby="emptyDescribedBy"
			:aria-disabled="saving || undefined"
			@click="start"
		>
			<span v-if="empty !== 'ask'" class="min-w-0 flex-1 break-words">{{
				label
			}}</span>
			<!-- A question with nothing past its label reads as a question
				whole, not as a label over nothing. -->
			<span v-else class="min-w-0 flex-1 break-words"
				><template v-if="prompt.rest"
					><span :class="cell === 'headed' ? 'sr-only' : 'doc-answer-runin'">{{
						runIn(prompt.head)
					}}</span
					><span class="doc-answer-question">{{
						` ${prompt.rest}`
					}}</span></template
				><span v-else class="doc-answer-question">{{ prompt.head }}</span
				><span v-if="aside" class="doc-answer-aside font-sans">{{
					aside
				}}</span></span
			>
			<span v-if="saving" class="doc-answer-mark font-sans">{{
				__('Saving…')
			}}</span>
		</button>
		<!-- The filled answer is named by its text; this says what it does. -->
		<span v-if="filled && !editing && !saving" :id="editId" class="sr-only">{{
			__('Change')
		}}</span>

		<!-- Mounted anew on each refusal, so each one is announced. -->
		<p
			v-if="failed && !saving"
			role="alert"
			class="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-p-sm text-ink-red-8"
		>
			{{ __('Not saved. Your text is still here.') }}
			<button
				type="button"
				class="doc-answer-control border border-outline-red-3 bg-surface-base text-ink-red-8 hover:bg-surface-red-1"
				@click="retry"
			>
				{{ __('Try again') }}
			</button>
		</p>
	</div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, watch } from 'vue'
import { isToClarify, MAX_TEXT } from '@/utils/documentTable'
import { promptOf, runIn } from '@/utils/documentView'
import {
	answerBoxId,
	answerFieldId,
	type AnswerEditor,
} from '@/composables/useAnswerEditor'
import { usePointerPress } from '@/composables/usePointerPress'

// One answer of the course document, edited in place (learning-services#920,
// design §1–§3). What it may do and when is the editor's: one answer open per
// page, conflicts with the agent, refused writes. This only shows the state
// and turns keys and clicks into the editor's calls.

export type EmptyMode = 'ask' | 'name' | 'blank' | 'hidden'

const props = defineProps<{
	/** The answer's id, `answerId(block, record, column)`. */
	id: string
	/** The answer's label as a reader sees it, `shortLabel(column)`. */
	label: string
	/**
	 * The question in full, `column.title`: it labels the open field, as
	 * what the student is answering. The same text as `label` for a
	 * question with nothing to cut, and then shown once all the same.
	 */
	question: string
	/** The answer as the document holds it. */
	value: string
	/** Required now: always, or by a condition that has fired. */
	required: boolean
	/** The column whose answer made this one required; null otherwise. */
	condition: string | null
	/**
	 * How the answer shows while empty, by the record (learning-services#975):
	 * `ask` — its label and question, the one to answer next or every one
	 * with the hints on; `name` — its label alone; `blank` — a table's cell
	 * with nothing in it, its label showing as it is pointed at or focused;
	 * `hidden` — nothing, the
	 * record offers it in its «You can also write» line.
	 */
	empty: EmptyMode
	/** Empty and optional, with the hints on: it says it can be skipped. */
	skippable?: boolean
	/**
	 * Set in a table's cell (learning-services#975): `headed` — the column's
	 * heading names the answer already; `named` — one more in the same cell,
	 * its label before its text. Enter then goes on to the row's next answer,
	 * Shift+Enter breaks the line.
	 */
	cell?: 'headed' | 'named'
	/** Written by the agent since the student last looked. */
	isNew: boolean
	editor: AnswerEditor
}>()

/**
 * A changed text given up by «Discard» or Esc, with the handle that brings it
 * back: the page offers the undo in one toast, so the answers do not each
 * show their own.
 */
const emit = defineEmits<{
	discarded: [handle: { undo: () => boolean }]
	/** Enter in a table's cell: the row opens its next answer. */
	next: []
}>()

const labelId = useId()
const noteId = useId()
const newId = useId()
const questionId = useId()
const clarifyId = useId()
const editId = useId()
const root = ref<HTMLElement | null>(null)
const field = ref<HTMLElement | null>(null)
const input = ref<HTMLTextAreaElement | null>(null)
const answer = ref<HTMLButtonElement | null>(null)

const editing = computed(() => props.editor.editing.value === props.id)
const saving = computed(() => props.editor.isSaving(props.id))
const failed = computed(() => props.id in props.editor.failed.value)
const conflict = computed(() =>
	editing.value ? props.editor.conflict.value : null
)
// A refused text shows in place of the server's, so the student sees what
// «Try again» will send.
const shown = computed(() => props.editor.valueOf(props.id, props.value))
const filled = computed(() => shown.value.trim() !== '')
// «уточнить у …»: an answer still, marked for the student to come back to.
const clarify = computed(() => filled.value && isToClarify(shown.value))
// An empty answer with a write in flight or refused still shows: it holds
// «Saving…» or «Try again». The rule is the editor's, so the record around
// the answer reads it the same.
const visible = computed(() =>
	props.editor.shows(props.id, props.value, props.empty !== 'hidden')
)

/** «Что случилось. » before the text: the label starts the paragraph. */
const lead = computed(() => `${runIn(props.label)} `)
const prompt = computed(() => promptOf(props.label, props.question))
/** The quiet word after a question: optional, or required by another answer. */
const aside = computed(() =>
	props.skippable
		? __('can be skipped')
		: props.required && props.condition
		? note.value
		: null
)
const emptyDescribedBy = computed(
	() =>
		[
			props.empty !== 'ask' && questionId,
			props.required && noteId,
			props.isNew && newId,
		]
			.filter(Boolean)
			.join(' ') || undefined
)

const note = computed(() =>
	props.condition
		? __('needed since “{0}” is filled').format(props.condition)
		: __('required')
)

const describedBy = computed(() =>
	[!saving.value && editId, props.isNew && newId, clarify.value && clarifyId]
		.filter(Boolean)
		.join(' ')
)

const draft = computed({
	get: () => props.editor.draft.value,
	set: (text: string) => {
		props.editor.draft.value = text
	},
})

// `field-sizing: content` grows the field with its text; where it is not
// supported (Safari, Firefox), the rows follow the text's length instead.
const rows = computed(() => {
	const text = draft.value
	const breaks = (text.match(/\n/g) ?? []).length
	return props.cell
		? Math.max(2, Math.ceil(text.length / 18) + breaks)
		: Math.max(3, Math.ceil(text.length / 48) + breaks + 1)
})

/** The focused element left the page, and the focus with it. */
const focusLost = () => {
	const at = document.activeElement
	return !at || at === document.body
}

/** Into the field, the caret after the text. */
function focusField() {
	const el = input.value
	el?.focus()
	el?.setSelectionRange(el.value.length, el.value.length)
}

/**
 * Opens the answer, or lands on the one in conflict that keeps it shut. One
 * whose write is in flight is marked disabled and does nothing at all.
 */
function start() {
	if (saving.value) return
	if (!props.editor.open(props.id)) props.editor.toConflict()
}

function discard() {
	const handle = props.editor.cancel()
	if (handle) emit('discarded', handle)
}

/**
 * Writes the refused text again. The alert and its «Try again» go while the
 * write is in flight, so the focus goes to the answer rather than the top of
 * the page; a second refusal mounts the alert anew. If the agent changed the
 * answer since, the editor opens it in conflict instead, and the field takes
 * the focus.
 */
async function retry() {
	const written = props.editor.retry(props.id)
	await nextTick()
	if (!editing.value && focusLost()) answer.value?.focus()
	await written
}

function onKeydown(event: KeyboardEvent) {
	// Mid-word in an input method, Esc closes its candidate list and the word
	// is not in the draft yet: the keys are the input method's. Safari sends
	// the key that ends the word with `isComposing` false, code 229 tells it.
	if (event.isComposing || event.keyCode === 229) return
	if (event.key === 'Escape') {
		// Esc here gives up the draft; the card or dialog around the answer
		// must not take it as its own.
		event.preventDefault()
		event.stopPropagation()
		discard()
	} else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
		event.preventDefault()
		void props.editor.save()
	} else if (
		props.cell &&
		event.key === 'Enter' &&
		!event.shiftKey &&
		event.target === input.value
	) {
		event.preventDefault()
		emit('next')
	}
}

// Set while the field swaps its buttons for the agent's choice or back. A
// browser fires `focusout` as the focused button leaves the page; that is
// not the student leaving. `heldFocus`: the focus was in the field as the
// swap began, so it comes back to the text if its button went.
let swapping = false
let heldFocus = false

const press = usePointerPress()

/**
 * Leaving the field saves it, unless the focus only moved to its own buttons.
 * In conflict with the agent the editor does not save until the student
 * chooses, so the field stays open with both versions. Nor does it save when
 * the window loses the focus (another tab, another app): the student comes
 * back to the field as they left it, and the page saves on leaving. The id
 * check keeps a late focusout, as the closed field leaves the page, from
 * saving another answer opened meanwhile.
 *
 * Left by a press of the mouse, it saves as the press ends: closed on the
 * mousedown, the field would move what was pressed from under the pointer
 * before the click (`usePointerPress`). Unless the press came back into the
 * field, or another answer opened meanwhile.
 */
function onFocusOut(event: FocusEvent) {
	const next = event.relatedTarget as Node | null
	if (next && field.value?.contains(next)) return
	if (!editing.value || swapping || !document.hasFocus()) return
	if (!press.pressed()) return void props.editor.save()
	press.afterPress(() => {
		if (!editing.value || !document.hasFocus()) return
		if (field.value?.contains(document.activeElement)) return
		void props.editor.save()
	})
}

// The focus goes into the field when it opens, and back to the answer when it
// closes from inside — a key or one of its buttons. Closed because the
// student moved elsewhere, it leaves the focus where they went; nor does it
// take the focus from another answer opened in its place, nor from what the
// page around it focused meanwhile (a record being deleted keeps it on its
// «Delete record», the answers there being inert). Whether the focus
// was inside is read as the editor closes, before the field leaves the page;
// the focus moves once the page shows the new state.
let returnFocus = false
watch(
	editing,
	(open) => {
		if (!open)
			returnFocus = !!root.value?.contains(document.activeElement ?? null)
	},
	{ flush: 'sync' }
)
watch(
	editing,
	(open) => {
		if (open) focusField()
		else if (returnFocus) {
			returnFocus = false
			if (props.editor.editing.value === null && focusLost())
				answer.value?.focus()
		}
	},
	{ flush: 'post' }
)

// The agent's choice replaces «Save» and «Discard», and goes again if the
// agent puts the text back. A focused button that went takes the focus out
// of the field: it comes back to the text, unless the student had left.
const choosing = computed(() => conflict.value !== null)
// Set before the page changes, on settled state only: the editor passes
// through a conflict for an instant as it opens an answer. Cleared once the
// page has changed, whatever the choice ended as: it may come and go within
// one update, and a watcher would see no change to clear it on.
watch(
	choosing,
	() => {
		if (!swapping) heldFocus = !!field.value?.contains(document.activeElement)
		swapping = true
		void nextTick(() => {
			swapping = false
			if (editing.value && heldFocus && focusLost()) input.value?.focus()
			heldFocus = false
		})
	},
	{ flush: 'pre' }
)

// An answer emptied or filled while closed swaps the filled button for the
// empty one's or back — an agent's write, a retry's read back. The
// focus on the one that went moves to the one that came.
// Cleared after the update, as the swap guard above is.
let onAnswer = false
watch(filled, () => {
	onAnswer ||= document.activeElement === answer.value
	void nextTick(() => {
		if (onAnswer && !editing.value && focusLost()) answer.value?.focus()
		onAnswer = false
	})
})

// A section started by hand mounts with its answer already open: no
// change of `editing` moves the focus then. The field takes it, unless the
// student is typing in another one.
onMounted(() => {
	const at = document.activeElement
	const typing =
		at instanceof HTMLTextAreaElement ||
		at instanceof HTMLInputElement ||
		(at instanceof HTMLElement && at.isContentEditable)
	if (editing.value && !typing) focusField()
})
</script>

<style scoped>
/* The document's font: an answer reads as a paragraph of it (design §1). */
.doc-answer-serif {
	font-family: 'Literata', Georgia, serif;
	/* Literata's own 400 file (index.css), lighter than the 500 the
	   headings take: the answer is text to read, not a title. Set rather
	   than inherited: the app's 420 would land on the same file today, but
	   only by the ranges' cut at 449. */
	font-weight: 400;
}

/* The label is quieter than the answer and heavier than the page's small
   print: it names, the answer is what is read (#960). */
.doc-answer-label {
	font-size: 0.875rem;
	font-weight: 500;
	line-height: 1.25rem;
}

/* A line of an answer holds 60–72 characters of Russian text at 17px: past
   that the eye loses the next line's start, short of it the text reads
   as a column (#960). The question, the field and its buttons keep to it
   too; the section's heading and the cards keep the article's width. */
.doc-answer-box {
	position: relative;
	max-width: 41rem;
	/* Reached from «In short»: clear of the sticky header, as a record's
	   card is (DocSection). */
	scroll-margin-top: 4.5rem;
}

/* «Saving…» beside the text, level with its first line. */
.doc-answer-mark {
	flex-shrink: 0;
	margin-top: 0.25rem;
	font-size: 0.75rem;
	white-space: nowrap;
	color: var(--ink-gray-6);
}

/* The label starts the paragraph, heavier than the text it names. */
.doc-answer-runin {
	font-weight: 600;
}

.doc-answer-text {
	font-size: 1rem;
	line-height: 1.5625rem;
}

@media (min-width: 640px) {
	.doc-answer-text {
		font-size: 1.0625rem;
		line-height: 1.6875rem;
	}
}

/* The answer reads as text, not as a control: no button chrome, just a
   tint on hover that says it opens. */
.doc-answer {
	display: flex;
	gap: 0.625rem;
	align-items: flex-start;
	width: calc(100% + 1rem);
	/* The tint's top padding is taken back: the text sits 4px under the
	   label, as the label's own margin says. */
	margin: -0.25rem -0.5rem 0;
	padding: 0.25rem 0.5rem;
	border-radius: 0.375rem;
	text-align: start;
	cursor: text;
}

.doc-answer:not(.is-saving):hover {
	background-color: var(--surface-gray-1);
}

/* Left «to clarify»: a tint as the old table gave it, besides the chip. */
.doc-answer.is-clarify {
	background-color: var(--surface-amber-1);
}

.doc-answer.is-clarify:not(.is-saving):hover {
	background-color: var(--surface-amber-2);
}

.doc-answer.is-saving {
	cursor: progress;
	color: var(--ink-gray-6);
}

/* An empty answer as a line of the sheet: the question in the document's
   italic, quieter than an answer (learning-services#975). */
.doc-answer-question {
	font-style: italic;
	color: var(--ink-gray-6);
}

.doc-answer-prompt.is-pending {
	color: var(--ink-gray-6);
}

.doc-answer-prompt.is-pending .doc-answer-runin,
.doc-answer-prompt.is-pending > span {
	font-weight: 500;
}

/* Wraps with the line: a condition names a course's label, which may not fit
   a half-width card or a phone's line. */
.doc-answer-aside {
	margin-inline-start: 0.5rem;
	font-size: 0.8125rem;
	font-style: normal;
	color: var(--ink-gray-5);
}

.doc-answer-field {
	display: block;
	box-sizing: border-box;
	width: calc(100% + 1rem);
	min-height: 4.5rem;
	margin: 0 -0.5rem;
	padding: 0.375rem 0.5rem;
	resize: vertical;
	border: 0;
	border-radius: 0.375rem;
	outline: 2px solid var(--outline-blue-6);
	background-color: var(--surface-base);
	field-sizing: content;
}

.doc-answer-quote {
	font-size: 0.9375rem;
	line-height: 1.55;
}

.doc-answer-control {
	min-height: 2.5rem;
	padding: 0 0.875rem;
	border-radius: 0.5rem;
	font-size: 0.875rem;
	font-weight: 500;
}

/* In a table's cell: the page's text face, smaller, the lines short. */
.is-cell .doc-answer-text {
	font-family: inherit;
	font-size: 0.875rem;
	line-height: 1.3125rem;
}

.is-cell .doc-answer-runin {
	font-weight: 400;
	color: var(--ink-gray-6);
}

/* What the record goes by: the row's first answer. */
.is-cell.is-title .doc-answer {
	font-weight: 500;
}

.is-cell .doc-answer-label {
	font-size: 0.8125rem;
	overflow-wrap: anywhere;
}

.is-cell .doc-answer-field {
	min-height: 3.5rem;
}

.is-cell .doc-answer-control {
	min-height: 2.25rem;
	padding: 0 0.625rem;
	font-size: 0.8125rem;
}

/* A cell with nothing in it: its label is there for the pointer, the
   keyboard and a screen reader, not for the eye reading the table. */
.doc-answer.is-blank > span:first-child {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	opacity: 0;
}

.doc-answer.is-blank:hover > span,
.doc-answer.is-blank:focus-visible > span {
	opacity: 1;
}

.doc-answer:focus-visible,
.doc-answer-control:focus-visible {
	outline: 2px solid var(--outline-blue-6);
	outline-offset: 2px;
}
</style>
