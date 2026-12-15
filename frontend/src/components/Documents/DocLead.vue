<template>
	<section
		class="doc-lead border-t border-outline-gray-2"
		:aria-labelledby="headingId"
		data-testid="document-lead"
	>
		<h2 :id="headingId" class="doc-lead-title text-ink-gray-9">
			{{ __('In short') }}
		</h2>
		<!-- role="list": Tailwind strips the markers, and VoiceOver in Safari
			then drops the list role and its count. -->
		<ul role="list">
			<li v-for="(line, i) in lines" :key="i">
				<!-- The whole line is the link, its label in the link's name:
					«not decided yet» alone would not say what is undecided. An
					answer the document has no place for leads nowhere. -->
				<component
					:is="line.place ? 'a' : 'div'"
					class="doc-lead-line"
					:href="line.place ? safeUrl(`#${line.place.anchor}`) : undefined"
					@click="(event: MouseEvent) => follow(event, line)"
				>
					<span class="doc-lead-label text-ink-gray-6">{{ line.label }}</span
					><span class="sr-only">: </span>
					<span
						v-if="line.value"
						class="doc-lead-value line-clamp-5 text-ink-gray-9 sm:line-clamp-3"
						>{{ line.value }}</span
					>
					<span v-else class="doc-lead-open text-ink-gray-6">{{
						__('not decided yet')
					}}</span>
				</component>
			</li>
		</ul>
	</section>
</template>

<script setup lang="ts">
import { useId } from 'vue'
import type { LeadLine, LeadPlace } from '@/utils/documentView'
import { safeUrl } from '@/utils/safeUrl'

// «In short» at the head of the course document (learning-services#963): the
// answers the course's author put first, so the page opens with what the
// student found out. The printed sheet opens with the same lines. A long
// answer is cut to three lines, five on a phone, where a line holds half as
// much; its line breaks run together. The whole of it is a click away, in
// its place in the document.

defineProps<{ lines: LeadLine[] }>()

const emit = defineEmits<{
	/**
	 * A line chosen, with whether it has an answer: the page takes the reader
	 * there, or opens the empty one.
	 */
	go: [place: LeadPlace, decided: boolean]
}>()

const headingId = useId()

/**
 * A plain click goes in the page. One with a modifier or another button is
 * the browser's: a new tab opens at the record's address.
 */
function follow(event: MouseEvent, line: LeadLine) {
	if (!line.place) return
	if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
	if (event.button !== 0) return
	event.preventDefault()
	emit('go', line.place, line.value !== '')
}
</script>

<style scoped>
.doc-lead {
	padding-top: 1.25rem;
}

/* Under the document's title and over its numbered sections, smaller than
   both: it heads a few lines, not a part of the document. */
.doc-lead-title {
	margin-bottom: 0.375rem;
	font-family: 'Literata', Georgia, serif;
	font-size: 1.125rem;
	font-weight: 500;
	line-height: 1.5rem;
}

/* The label over its answer on a phone; beside it from 640px. The padding
   is the hover's tint, taken back so the text keeps the page's edge. */
.doc-lead-line {
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	align-content: center;
	min-height: 2.5rem;
	margin-inline: -0.5rem;
	padding: 0.375rem 0.5rem;
	border-radius: 0.375rem;
}

/* «Not decided yet» is set as the label is, in the page's sans: what is
   decided is what the eye should meet. */
.doc-lead-label,
.doc-lead-open {
	font-size: 0.875rem;
	line-height: 1.25rem;
	overflow-wrap: anywhere;
}

/* The reading face of an answer (DocAnswer's `.doc-answer-text`). */
.doc-lead-value {
	font-family: 'Literata', Georgia, serif;
	font-size: 1rem;
	font-weight: 400;
	line-height: 1.5625rem;
	overflow-wrap: anywhere;
}

@media (min-width: 640px) {
	.doc-lead-line {
		grid-template-columns: 11rem minmax(0, 1fr);
		column-gap: 1.5rem;
		align-content: start;
	}

	/* On the answer's first line, its baseline a hair lower. */
	.doc-lead-label,
	.doc-lead-open {
		padding-top: 0.0625rem;
		line-height: 1.6875rem;
	}

	.doc-lead-value {
		font-size: 1.0625rem;
		line-height: 1.6875rem;
	}
}

a.doc-lead-line:hover {
	background-color: var(--surface-gray-1);
}

a.doc-lead-line:is(:hover, :focus-visible) .doc-lead-open {
	text-decoration: underline;
	text-underline-offset: 3px;
}

.doc-lead-line:focus-visible {
	outline: 2px solid var(--outline-blue-6);
	outline-offset: 2px;
}
</style>
