<template>
	<div v-if="visible" ref="root">
		<p :id="labelId" class="mb-1 text-p-sm text-ink-gray-6">{{ label }}</p>
		<span
			v-if="isNew"
			class="mb-1 inline-block rounded-full bg-surface-blue-2 px-2 py-0.5 text-p-xs font-medium text-ink-blue-9"
			>{{ __('new from the agent') }}</span
		>

		<div v-if="editing" ref="field" @focusout="leave">
			<textarea
				ref="input"
				v-model="draft"
				class="doc-answer-text doc-answer-field"
				:rows="rows"
				:maxlength="MAX_TEXT"
				:aria-labelledby="labelId"
				:aria-required="required || undefined"
				@keydown="keys"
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
					class="doc-answer-quote mb-2.5 whitespace-pre-line break-words text-ink-gray-8"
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
						class="doc-answer-control bg-surface-blue-6 text-ink-blue-1 hover:bg-surface-blue-7"
						@mousedown.prevent
						@click="editor.keepMine()"
					>
						{{ __('Keep mine') }}
					</button>
				</div>
			</div>

			<div v-else class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
				<button
					type="button"
					class="doc-answer-control bg-surface-blue-6 text-ink-blue-1 hover:bg-surface-blue-7"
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
				<!-- Keys are for a keyboard; a phone has neither Ctrl nor Esc. -->
				<span class="hidden text-p-xs text-ink-gray-6 sm:inline">{{
					__('Saved when you leave the field · Ctrl+Enter to save')
				}}</span>
			</div>
		</div>

		<button
			v-else-if="filled"
			ref="answer"
			type="button"
			class="doc-answer doc-answer-text"
			:class="{ 'is-saving': saving }"
			:aria-describedby="labelId"
			:aria-disabled="saving || undefined"
			@click="start"
		>
			<span class="min-w-0 flex-1 whitespace-pre-line break-words">{{
				shown
			}}</span>
			<span
				v-if="saving"
				class="mt-1.5 shrink-0 font-sans text-p-xs text-ink-gray-6"
				>{{ __('Saving…') }}</span
			>
			<span
				v-else
				class="doc-answer-pen lucide-pencil mt-1.5 size-4 shrink-0 text-ink-blue-7"
				aria-hidden="true"
			/>
		</button>

		<button
			v-else
			ref="answer"
			type="button"
			class="doc-answer-empty"
			:class="{ 'is-missing': missing, 'is-saving': saving }"
			:aria-label="__('Answer the question “{0}”').format(label)"
			:aria-describedby="missing ? noteId : undefined"
			:aria-disabled="saving || undefined"
			@click="start"
		>
			{{ saving ? __('Saving…') : __('Add an answer')
			}}<span v-if="missing" :id="noteId" class="ms-2 text-p-xs font-medium"
				>· {{ note }}</span
			>
		</button>

		<p
			v-if="failed"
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
import { computed, nextTick, ref, useId, watch } from 'vue'
import { MAX_TEXT } from '@/utils/documentTable'
import type { AnswerEditor } from '@/composables/useAnswerEditor'

// One answer of the course document, edited in place (learning-services#920,
// design §1–§3). What it may do and when is the editor's: one answer open per
// page, conflicts with the agent, refused writes. This only shows the state
// and turns keys and clicks into the editor's calls.

const props = defineProps<{
	/** The answer's id, `answerId(block, record, column)`. */
	id: string
	/** The question. */
	label: string
	/** The answer as the document holds it. */
	value: string
	/** Required now: always, or by a condition that has fired. */
	required: boolean
	/** The column whose answer made this one required; null otherwise. */
	condition: string | null
	/** Empty answers show as «Add an answer»; otherwise nothing renders. */
	showEmpty: boolean
	/** Written by the agent since the student last looked. */
	isNew: boolean
	editor: AnswerEditor
}>()

/**
 * A changed text given up by «Discard» or Esc: the page offers the undo in
 * one toast, so the answers do not each show their own.
 */
const emit = defineEmits<{ undo: [handle: { undo: () => boolean }] }>()

const labelId = useId()
const noteId = useId()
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
const missing = computed(() => props.required && !filled.value)
// An empty answer with a write in flight or refused still shows: it holds
// «Saving…» or «Try again».
const visible = computed(
	() =>
		props.showEmpty ||
		filled.value ||
		editing.value ||
		saving.value ||
		failed.value
)

const note = computed(() =>
	props.condition
		? __('needed since “{0}” is filled').format(props.condition)
		: __('required')
)

const draft = computed({
	get: () => props.editor.draft.value,
	set: (text: string) => {
		props.editor.draft.value = text
	},
})

// `field-sizing: content` grows the field with its text; where it is not
// supported (Safari), the rows follow the text's length instead.
const rows = computed(() => {
	const text = draft.value
	const breaks = (text.match(/\n/g) ?? []).length
	return Math.max(3, Math.ceil(text.length / 48) + breaks + 1)
})

function start() {
	props.editor.open(props.id)
}

function discard() {
	const handle = props.editor.cancel()
	if (handle) emit('undo', handle)
}

/**
 * Writes the refused text again. Taken, the alert and its button go: the
 * focus goes to the answer rather than the top of the page, unless the
 * student has moved on meanwhile. If the agent changed the answer since, the
 * editor opens it in conflict instead, and the field takes the focus.
 */
async function retry() {
	const taken = await props.editor.retry(props.id)
	await nextTick()
	const at = document.activeElement
	if (taken && (!at || at === document.body || root.value?.contains(at)))
		answer.value?.focus()
}

function keys(event: KeyboardEvent) {
	// Mid-word in an input method, Esc closes its candidate list and the word
	// is not in the draft yet: the keys are the input method's. Safari sends
	// the key that ends the word with `isComposing` false, code 229 tells it.
	if (event.isComposing || event.keyCode === 229) return
	if (event.key === 'Escape') {
		// Not the dialog or card around the answer: Esc here is for the field.
		event.preventDefault()
		event.stopPropagation()
		discard()
	} else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
		event.preventDefault()
		void props.editor.save()
	}
}

/**
 * Leaving the field saves it, unless the focus only moved to its own buttons.
 * In conflict with the agent the editor does not save until the student
 * chooses, so the field stays open with both versions. The id check keeps a
 * late focusout (a browser fires one as the closed field leaves the page)
 * from saving another answer opened meanwhile.
 */
function leave(event: FocusEvent) {
	const next = event.relatedTarget as Node | null
	if (next && field.value?.contains(next)) return
	if (!editing.value) return
	void props.editor.save()
}

// The focus goes into the field when it opens, and back to the answer when it
// closes from inside — a key or one of its buttons. Closed because the
// student moved elsewhere, it leaves the focus where they went. Whether the
// focus was inside is read as the editor closes, before the field leaves the
// page; the focus moves once the page shows the new state.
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
		if (open) {
			const el = input.value
			el?.focus()
			el?.setSelectionRange(el.value.length, el.value.length)
		} else if (returnFocus) {
			returnFocus = false
			answer.value?.focus()
		}
	},
	{ flush: 'post' }
)
</script>

<style scoped>
.doc-answer-text {
	font-family: 'Literata', Georgia, serif;
	font-size: 1.0625rem;
	line-height: 1.6;
	color: var(--ink-gray-9);
}

/* The answer reads as text, not as a control: no button chrome, just a
   tint on hover and the pencil that says it opens. */
.doc-answer {
	display: flex;
	gap: 0.625rem;
	align-items: flex-start;
	width: calc(100% + 1rem);
	margin: 0 -0.5rem;
	padding: 0.25rem 0.5rem;
	border-radius: 0.375rem;
	text-align: start;
	cursor: text;
}

.doc-answer:hover {
	background-color: var(--surface-gray-1);
}

/* Seen on touch screens too, where nothing hovers. */
.doc-answer-pen {
	opacity: 0.6;
}

.doc-answer:hover .doc-answer-pen {
	opacity: 1;
}

.doc-answer.is-saving,
.doc-answer-empty.is-saving {
	cursor: progress;
	color: var(--ink-gray-6);
}

.doc-answer.is-saving:hover {
	background-color: transparent;
}

.doc-answer-empty {
	display: block;
	width: 100%;
	min-height: 2.75rem;
	padding: 0.625rem 0.75rem;
	border: 1px dashed var(--outline-gray-3);
	border-radius: 0.5rem;
	text-align: start;
	font-size: 0.875rem;
	font-weight: 500;
	color: var(--ink-gray-7);
	cursor: text;
}

.doc-answer-empty:hover {
	background-color: var(--surface-gray-1);
}

.doc-answer-empty.is-missing {
	border-color: var(--outline-amber-5);
	background-color: var(--surface-amber-1);
	color: var(--ink-amber-9);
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
	font-family: 'Literata', Georgia, serif;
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

.doc-answer:focus-visible,
.doc-answer-empty:focus-visible,
.doc-answer-control:focus-visible {
	outline: 2px solid var(--outline-blue-6);
	outline-offset: 2px;
}
</style>
