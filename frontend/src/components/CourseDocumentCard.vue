<template>
	<section
		v-if="documents.length"
		class="space-y-4"
		data-testid="course-documents"
	>
		<h2 class="text-3xl-semibold text-ink-gray-9">
			{{ enrolled ? __('Your document') : __('What you will get') }}
		</h2>
		<div
			v-for="doc in documents"
			:key="doc.artifact"
			class="max-w-prose space-y-2"
		>
			<div class="flex items-start gap-2">
				<span
					class="lucide-file-text mt-1 size-5 shrink-0 text-ink-gray-6"
					aria-hidden="true"
				/>
				<span class="text-lg-semibold text-ink-gray-9">{{ doc.title }}</span>
			</div>
			<!-- The count and its bar are the document head's, and what the
			agent wrote since the student looked (design §8). -->
			<template v-if="enrolled && doc.blocks_total">
				<DocProgress
					:progress="summaryProgress(doc)"
					class="max-w-[28rem] pt-1"
					data-testid="course-document-progress"
				/>
				<p
					v-if="doc.new_since_visit"
					class="text-p-sm text-ink-blue-8"
					data-testid="course-document-news"
				>
					{{ plural(doc.new_since_visit, AGENT_ADDED) }}
				</p>
			</template>
			<p v-else class="text-p-base text-ink-gray-7">
				{{
					__(
						'Built lesson by lesson on your own project, with your agent. It stays yours after the course.'
					)
				}}
			</p>
			<!-- What will be in the document: its sections answer the hard decisions
			of the task (learning-services#856). In two columns on a wide screen,
			read down each; a student sees which are filled. -->
			<div
				v-if="doc.blocks?.length"
				class="pt-2"
				data-testid="course-document-sections"
			>
				<p
					:id="`course-document-${doc.artifact}-sections`"
					class="text-p-sm font-medium text-ink-gray-6"
				>
					{{ __('Document sections') }}
				</p>
				<!-- role="list": Tailwind strips the markers, and VoiceOver in Safari
				then drops the list role, its count and its caption. -->
				<ul
					role="list"
					class="mt-2 gap-x-6 sm:columns-2"
					:aria-labelledby="`course-document-${doc.artifact}-sections`"
				>
					<li
						v-for="block in doc.blocks"
						:key="block.key"
						class="flex break-inside-avoid items-start gap-2 py-0.5 text-p-base text-ink-gray-8"
						:data-filled="
							showFill(doc) ? String(stateOf(block) === 'done') : null
						"
						:data-state="showFill(doc) ? stateOf(block) : null"
					>
						<!-- Each state a mark of its own shape, so none is told by
						colour alone; the draft's dot is the bar's amber. -->
						<template v-if="showFill(doc)">
							<span
								v-if="stateOf(block) === 'draft'"
								class="mt-0.5 flex size-4 shrink-0 items-center justify-center"
								aria-hidden="true"
							>
								<span class="size-2.5 rounded-full" :class="STATE_DOT.draft" />
							</span>
							<span
								v-else
								class="mt-0.5 size-4 shrink-0"
								:class="
									stateOf(block) === 'done'
										? 'lucide-circle-check text-ink-green-6'
										: 'lucide-circle text-ink-gray-4'
								"
								aria-hidden="true"
							/>
						</template>
						<span
							v-else
							class="mt-2.5 size-1.5 shrink-0 rounded-full bg-surface-gray-5"
							aria-hidden="true"
						/>
						<span>
							{{ block.title }}
							<span v-if="showFill(doc)" class="sr-only">
								— {{ STATE_WORDS[stateOf(block)]() }}</span
							>
						</span>
					</li>
				</ul>
			</div>
			<!-- The button is the link itself: a button inside a link is two
			controls for one action. -->
			<div v-if="enrolled && doc.blocks_total" class="pt-1">
				<Button
					variant="subtle"
					:label="__('Open the document')"
					:route="{
						name: 'Document',
						params: { courseName, artifact: doc.artifact },
					}"
				/>
			</div>
		</div>
	</section>
</template>

<script setup lang="ts">
import { Button } from 'frappe-ui'
import DocProgress from '@/components/Documents/DocProgress.vue'
import type {
	ProgramDocument,
	ProgramDocumentBlock,
} from '@/utils/courseProgram'
import {
	AGENT_ADDED,
	listedState,
	STATE_DOT,
	summaryProgress,
	type SectionState,
} from '@/utils/documentView'
import { plural } from '@/utils/plural'

// What the course leaves the student with (learning-services#340): for a
// visitor its promise, for a student the document itself and how far it is.
// A section of the overview's main column, between the task the course helps
// with and its programme (learning-services#854).
const props = defineProps<{
	documents: ProgramDocument[]
	courseName: string
	enrolled: boolean
}>()

// The marks only for a student, and only where the server said where the
// sections stand.
const showFill = (doc: ProgramDocument): boolean =>
	props.enrolled &&
	Boolean(doc.blocks?.some((block) => listedState(block) !== null))

// Each section by the state the bar above draws it with: a draft is not
// «not filled yet» (learning-services#953). Only `filled` from an older
// server: done or not.
const stateOf = (block: ProgramDocumentBlock): SectionState =>
	listedState(block) ?? 'empty'

const STATE_WORDS: Record<SectionState, () => string> = {
	done: () => __('section filled'),
	draft: () => __('draft'),
	empty: () => __('not filled yet'),
}
</script>
