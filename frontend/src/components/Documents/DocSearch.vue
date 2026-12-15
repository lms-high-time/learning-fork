<template>
	<div
		v-if="offered || query || within"
		ref="root"
		class="flex flex-wrap items-center gap-x-4 gap-y-1.5"
		@focusin="within = true"
		@focusout="onFocusOut"
	>
		<div class="doc-search-box">
			<span
				class="doc-search-icon lucide-search size-4 text-ink-gray-6"
				aria-hidden="true"
			/>
			<!-- Named with its section: a page may have several. -->
			<span :id="labelId" hidden>{{ __('Find in records') }}</span>
			<input
				ref="input"
				v-model="query"
				type="search"
				class="doc-search-input border border-outline-gray-3 bg-surface-base text-ink-gray-9"
				autocomplete="off"
				:placeholder="__('Find in records')"
				:aria-labelledby="`${labelId} ${heading}`"
				@keydown.esc="onEscape"
			/>
			<button
				v-if="query"
				type="button"
				class="doc-search-clear text-ink-gray-7 hover:text-ink-gray-9"
				:aria-label="__('Clear the search')"
				@mousedown.prevent
				@click="clear"
			>
				<span class="lucide-x size-4" aria-hidden="true" />
			</button>
		</div>
		<!-- Always there with the field, so each new count is announced;
			with nothing to say it takes back the gap before it. -->
		<p
			aria-live="polite"
			class="text-p-sm text-ink-gray-7"
			:class="{ '-ms-4': !result }"
		>
			{{ result }}
		</p>
	</div>
</template>

<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { usePointerPress } from '@/composables/usePointerPress'
import { RECORDS_FOUND } from '@/utils/documentView'
import { plural } from '@/utils/plural'

// The search over a long section's records, above its cards
// (learning-services#963). It only takes the text and says what came of it;
// which cards show is the section's (`useRecordSearch`).
//
// Once there, it stays while there is a text in it or the focus: the section
// may come down to a few records under it, and the field must not go with
// the cards still filtered, nor from under the student's typing.

const props = defineProps<{
	/** The section has enough records to search. */
	offered: boolean
	/** How many records were found; null with nothing to look for. */
	count: number | null
	/** The id of the section's heading: the field is named with it. */
	heading: string
}>()

const query = defineModel<string>({ required: true })

const labelId = useId()
const root = ref<HTMLElement | null>(null)
const input = ref<HTMLInputElement | null>(null)

const result = computed(() => {
	if (props.count === null) return ''
	return props.count
		? plural(props.count, RECORDS_FOUND)
		: __('No records found')
})

const within = ref(false)
const press = usePointerPress()

// Left by a press of the mouse, the field goes as the press ends: gone on the
// mousedown, it would move what was pressed from under the pointer.
function onFocusOut(event: FocusEvent) {
	if (root.value?.contains(event.relatedTarget as Node | null)) return
	press.afterPress(() => {
		within.value = !!root.value?.contains(document.activeElement)
	})
}

/** The focus goes to the field: the button leaves with the text. */
function clear() {
	input.value?.focus()
	query.value = ''
}

// With nothing to clear, Esc is the page's. Mid-word in an input method it
// is the input method's (see DocAnswer).
function onEscape(event: KeyboardEvent) {
	if (!query.value || event.isComposing || event.keyCode === 229) return
	event.preventDefault()
	event.stopPropagation()
	query.value = ''
}
</script>

<style scoped>
.doc-search-box {
	position: relative;
	flex: 1 1 14rem;
}

.doc-search-icon {
	position: absolute;
	inset-block: 0;
	inset-inline-start: 0.75rem;
	margin-block: auto;
	pointer-events: none;
}

/* 16px on a phone: iOS zooms the page into a smaller field. */
.doc-search-input {
	width: 100%;
	height: 2.5rem;
	padding-inline: 2.25rem 2.5rem;
	border-radius: 0.5rem;
	font-size: 1rem;
	appearance: none;
}

@media (min-width: 640px) {
	.doc-search-box {
		max-width: 22rem;
	}

	.doc-search-input {
		font-size: 0.875rem;
	}
}

.doc-search-input::placeholder {
	color: var(--ink-gray-6);
	opacity: 1;
}

/* The field's own button clears it, named and 40px wide. */
.doc-search-input::-webkit-search-cancel-button {
	display: none;
}

.doc-search-clear {
	position: absolute;
	inset-block: 0;
	inset-inline-end: 0;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 2.5rem;
	border-radius: 0.5rem;
}

/* The forms plugin's blue border and ring on a focused field go: the page's
   controls have one ring, the outline below. */
.doc-search-input:focus {
	border-color: var(--outline-gray-3);
	box-shadow: none;
}

.doc-search-input:focus-visible,
.doc-search-clear:focus-visible {
	outline: 2px solid var(--outline-blue-6);
	outline-offset: 2px;
}
</style>
