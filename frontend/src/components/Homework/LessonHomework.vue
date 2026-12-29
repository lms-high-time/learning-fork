<template>
	<section
		v-if="homework"
		id="homework"
		class="px-5 pb-10"
		data-testid="lesson-homework"
	>
		<div class="max-w-xl space-y-4 border-t border-outline-gray-1 pt-6">
			<header class="space-y-1">
				<div class="text-p-sm text-ink-gray-5">{{ __('Lesson homework') }}</div>
				<div class="flex items-start justify-between gap-3">
					<h2 class="text-xl-semibold text-ink-gray-9">
						{{ homework.title }}
					</h2>
					<span
						class="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-p-xs font-medium"
						:class="STATUS_CLASSES[submission?.status ?? 'none']"
						data-testid="homework-status"
						>{{ statusLabel(submission?.status) }}</span
					>
				</div>
				<div class="text-p-sm text-ink-gray-6" data-testid="homework-due">
					{{ dueLabel(homework.due, submission?.due_at, !practice) }}
					<span
						v-if="isOverdue(submission)"
						class="font-medium text-ink-red-6"
						data-testid="homework-overdue"
						>· {{ __('Overdue') }}</span
					>
				</div>
				<p
					v-if="practice && invited"
					class="text-p-sm text-ink-gray-6"
					data-testid="homework-practice"
				>
					{{
						__(
							"If you'd like to try it in your own work, you can send it here."
						)
					}}
				</p>
			</header>

			<div
				v-if="homework.description"
				v-safe-html:rich="render(homework.description)"
				class="prose prose-sm max-w-none text-ink-gray-8"
			/>
			<p
				v-if="editable && invited && !hasOwnNoCasePart(homework.description)"
				class="text-p-sm text-ink-gray-6"
				data-testid="homework-no-own-case"
			>
				{{
					practice
						? __(
								'No case of your own? Use an example from the lesson, or skip this.'
						  )
						: __('No case of your own? Use an example from the lesson.')
				}}
			</p>

			<!-- The tutor's word comes first: it is what the learner acts on. -->
			<div
				v-if="submission?.status === 'Returned' && comment"
				class="rounded-5 bg-surface-amber-1 px-3 py-2 text-p-sm text-ink-amber-7"
				data-testid="homework-comment"
			>
				<div class="font-medium">{{ __("Reviewer's comment") }}</div>
				<p class="mt-1 whitespace-pre-line">{{ comment }}</p>
			</div>

			<!-- Accepted: the verdict, and the answer as it was accepted. -->
			<template v-if="!editable && submission">
				<p
					class="text-p-sm font-medium text-ink-green-7"
					data-testid="homework-accepted"
				>
					{{ acceptedLine }}
				</p>
				<p
					v-if="submission.answer"
					class="whitespace-pre-line text-p-sm text-ink-gray-8"
				>
					{{ submission.answer }}
				</p>
				<HomeworkFiles :files="submission.files" />
			</template>

			<form v-else class="space-y-3" @submit.prevent="send">
				<textarea
					v-if="textAllowed"
					v-model="draft"
					rows="6"
					class="w-full rounded-5 border border-outline-gray-2 p-3 text-p-sm leading-relaxed text-ink-gray-9"
					:aria-label="__('Your answer')"
					:placeholder="__('Your answer')"
				/>

				<div v-if="filesAllowed" class="space-y-2">
					<ul v-if="keptFiles.length || added.length" class="space-y-1">
						<li
							v-for="file in keptFiles"
							:key="file.id"
							class="flex items-center justify-between gap-3 text-p-sm"
						>
							<a
								:href="safeUrl(file.url)"
								download
								class="min-w-0 truncate font-medium text-ink-gray-8 underline underline-offset-2"
								>{{ file.name }}</a
							>
							<button
								type="button"
								class="shrink-0 text-ink-gray-5 hover:text-ink-gray-8"
								:data-testid="`homework-remove-${file.id}`"
								:aria-label="__('Detach {0}').format(file.name)"
								@click="removed.push(file.id)"
							>
								{{ __('Detach') }}
							</button>
						</li>
						<li
							v-for="(file, index) in added"
							:key="`new-${index}`"
							class="flex items-center justify-between gap-3 text-p-sm"
						>
							<span class="min-w-0 truncate text-ink-gray-8">
								{{ file.name }}
								<span class="text-ink-gray-5">{{ formatSize(file.size) }}</span>
							</span>
							<button
								type="button"
								class="shrink-0 text-ink-gray-5 hover:text-ink-gray-8"
								:aria-label="__('Detach {0}').format(file.name)"
								@click="added.splice(index, 1)"
							>
								{{ __('Detach') }}
							</button>
						</li>
					</ul>
					<!-- The input is hidden; the ring shows where keyboard focus is. -->
					<label
						class="inline-flex cursor-pointer rounded-4 focus-within:ring-2 focus-within:ring-outline-gray-3"
					>
						<input type="file" multiple class="sr-only" @change="onFiles" />
						<span
							class="rounded-4 bg-surface-gray-2 px-3 py-1.5 text-p-sm font-medium text-ink-gray-8"
						>
							{{ __('Attach files') }}
						</span>
					</label>
					<p
						v-if="tooLarge"
						id="homework-too-large"
						role="alert"
						class="text-p-sm text-ink-red-6"
						data-testid="homework-too-large"
					>
						{{
							__(
								'New files add up to more than {0} MB. Attach fewer at a time.'
							).format(SAVE_LIMIT_MB)
						}}
					</p>
				</div>

				<Button
					type="submit"
					variant="solid"
					:label="submitted ? __('Save') : __('Hand in')"
					:loading="saving"
					:disabled="tooLarge || empty || saving"
					:aria-describedby="tooLarge ? 'homework-too-large' : undefined"
				/>
			</form>

			<HomeworkHistory :history="submission?.history ?? []" :me="me" />
			<HomeworkVersions :versions="submission?.versions ?? []" />
		</div>
	</section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, toRef, watch } from 'vue'
import MarkdownIt from 'markdown-it'
import { Button } from 'frappe-ui'
import { sessionStore } from '@/stores/session'
import HomeworkFiles from '@/components/Homework/HomeworkFiles.vue'
import HomeworkHistory from '@/components/Homework/HomeworkHistory.vue'
import HomeworkVersions from '@/components/Homework/HomeworkVersions.vue'
import { useHomework } from '@/composables/useHomework'
import { safeUrl } from '@/utils/safeUrl'
import {
	canEdit,
	dueLabel,
	formatMoment,
	formatSize,
	hasOwnNoCasePart,
	isFilesAllowed,
	isOverdue,
	isPractice,
	isTextAllowed,
	lastComment,
	lastEvent,
	newFilesTooLarge,
	SAVE_LIMIT_MB,
	statusLabel,
	STATUS_CLASSES,
	whoLabel,
} from '@/utils/homework'

// The homework under a lesson (learning-services#439): the author's
// assignment, and the learner's answer in the chosen space. One save — text,
// removed files and new ones together — is one version.

const props = defineProps<{ lesson: string; course: string }>()

const { homework, submission, saving, save } = useHomework(
	toRef(props, 'lesson'),
	toRef(props, 'course')
)

// The reader, named «You» in the journal.
const session = sessionStore()
const me = computed(() => session.user as string | null)

const markdown = new MarkdownIt({ html: false, linkify: true })
const render = (text: string) => markdown.render(text)

const textAllowed = computed(() =>
	homework.value ? isTextAllowed(homework.value.answer_mode) : false
)
const filesAllowed = computed(() =>
	homework.value ? isFilesAllowed(homework.value.answer_mode) : false
)
const editable = computed(() => canEdit(submission.value?.status))
// Practice (learning-services#627): no deadline, and an offer, not a demand —
// made while there is nothing handed in yet.
const practice = computed(() => isPractice(submission.value ?? homework.value))
const invited = computed(
	() => !submission.value || submission.value.status === 'Assigned'
)
const submitted = computed(() => Boolean(submission.value?.version))
const comment = computed(() => lastComment(submission.value?.history ?? []))

const acceptedLine = computed(() => {
	const row = lastEvent(submission.value?.history ?? [], 'accepted')
	return [
		__('Accepted'),
		row ? whoLabel(row, me.value) : null,
		row?.at ? formatMoment(row.at) : null,
	]
		.filter(Boolean)
		.join(' · ')
})

// The form: what the learner is about to save.
const draft = ref('')
const removed = ref<string[]>([])
const added = ref<File[]>([])

const keptFiles = computed(() =>
	(submission.value?.files ?? []).filter(
		(file) => !removed.value.includes(file.id)
	)
)
const tooLarge = computed(() => newFilesTooLarge(added.value))
// Nothing to hand in: no text, no file kept, none added.
const empty = computed(
	() =>
		!(textAllowed.value && draft.value.trim()) &&
		!keptFiles.value.length &&
		!added.value.length
)

// A fresh read — another lesson, or the answer just saved — resets the form.
watch(
	[
		() => props.lesson,
		() => submission.value?.id,
		() => submission.value?.version,
	],
	() => {
		draft.value = submission.value?.answer ?? ''
		removed.value = []
		added.value = []
	},
	{ immediate: true }
)

// «Homework» links here with `#homework`. The router does not scroll to a hash,
// and the block appears only once its read answers, so it scrolls itself.
watch(homework, (value, before) => {
	if (!value || before || window.location.hash !== '#homework') return
	nextTick(() =>
		document
			.getElementById('homework')
			?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
	)
})

function onFiles(event: Event) {
	const input = event.target as HTMLInputElement
	added.value.push(...Array.from(input.files ?? []))
	input.value = ''
}

async function send() {
	if (tooLarge.value || empty.value || saving.value) return
	await save({
		answer: textAllowed.value ? draft.value : undefined,
		removeFiles: filesAllowed.value ? [...removed.value] : [],
		files: filesAllowed.value ? [...added.value] : [],
	})
}
</script>
