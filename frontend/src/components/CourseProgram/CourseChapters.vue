<template>
	<!-- The programme as a list of chapters, in place of the lesson map and the
	slider: the course's shape at a glance, the student's chapter open and the
	next lesson marked; a lesson's opening and the way in open under it
	(learning-services#636). -->
	<section
		data-testid="course-chapters"
		aria-labelledby="course-chapters-title"
	>
		<div class="mb-4 flex flex-wrap items-baseline justify-between gap-x-4">
			<h2 id="course-chapters-title" class="text-3xl-semibold text-ink-gray-9">
				{{ __('Course program') }}
			</h2>
			<span class="text-base text-ink-gray-6">{{ stats }}</span>
		</div>
		<!-- A chapter of one lesson is that lesson: two clicks opened one thought
		twice (learning-services#1007). -->
		<ol
			v-if="flat"
			class="border-y border-outline-gray-2 py-2"
			data-testid="course-lessons-flat"
		>
			<li
				v-for="(chapter, chapterIndex) in program.chapters"
				:key="chapterIndex"
			>
				<ProgramLessonItem
					:lesson="chapter.lessons[0]"
					:status="statusOf(chapter.lessons[0])"
					:number="chapterIndex + 1"
					:lesson-href="lessonUrl(chapterIndex, 0)"
				/>
			</li>
		</ol>
		<ol
			v-else
			class="divide-y divide-outline-gray-2 border-y border-outline-gray-2"
		>
			<li
				v-for="(chapter, chapterIndex) in program.chapters"
				:key="chapterIndex"
			>
				<details
					class="group/chapter"
					:open="openChapters.includes(chapterIndex)"
					data-testid="course-chapter"
					@toggle="toggleChapter(chapterIndex, $event)"
				>
					<!-- Named by its title and count: the description under it is
					read, not announced as the button's name. -->
					<summary
						:aria-labelledby="`chapter-${chapterIndex}-title chapter-${chapterIndex}-count`"
						class="grid cursor-pointer list-none grid-cols-[2rem_minmax(0,1fr)_auto] items-start gap-3 rounded-4 py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-blue-6 [&::-webkit-details-marker]:hidden"
					>
						<span
							class="flex size-8 items-center justify-center rounded-full text-p-sm font-semibold tabular-nums"
							:class="chapterMarkClass(chapter, chapterIndex)"
							aria-hidden="true"
						>
							<span
								v-if="progressOf(chapter)?.done"
								class="lucide-check size-4"
							/>
							<template v-else>{{ chapterIndex + 1 }}</template>
						</span>
						<span class="min-w-0 pt-1">
							<span
								:id="`chapter-${chapterIndex}-title`"
								class="block text-lg-semibold text-ink-gray-9"
							>
								{{ chapter.title }}
							</span>
							<!-- What a chapter is about helps a visitor decide; a student
							reads it on the chapter they open — seven paragraphs of
							it hid the list (learning-services#636). -->
							<span
								v-if="chapter.description"
								class="mt-1 text-p-base text-ink-gray-6"
								:class="enrolled ? 'hidden group-open/chapter:block' : 'block'"
							>
								{{ chapter.description }}
							</span>
						</span>
						<span
							class="flex items-center gap-2 pt-1.5 text-p-sm tabular-nums text-ink-gray-6"
						>
							<span data-testid="chapter-count" aria-hidden="true">{{
								countOf(chapter)
							}}</span>
							<span :id="`chapter-${chapterIndex}-count`" class="sr-only">{{
								countWords(chapter)
							}}</span>
							<span
								class="lucide-chevron-down size-4 text-ink-gray-5 transition-transform group-open/chapter:rotate-180 motion-reduce:transition-none"
								aria-hidden="true"
							/>
						</span>
					</summary>

					<ol class="pb-4 md:ps-11">
						<li
							v-for="(lesson, lessonIndex) in chapter.lessons"
							:key="lesson.id"
						>
							<ProgramLessonItem
								:lesson="lesson"
								:status="statusOf(lesson)"
								:number="lessonIndex + 1"
								:lesson-href="lessonUrl(chapterIndex, lessonIndex)"
							/>
						</li>
					</ol>
				</details>
			</li>
		</ol>
	</section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import ProgramLessonItem from '@/components/CourseProgram/ProgramLessonItem.vue'
import { CHAPTERS, LESSONS, plural } from '@/utils/plural'
import {
	chapterProgress,
	lessonStatus,
	openChapter,
	type LessonStatus,
	type ProgramChapter,
	type ProgramData,
	type ProgramLesson,
} from '@/utils/courseProgram'

const props = defineProps<{
	program: ProgramData
	courseName: string
}>()

const router = useRouter()

const enrolled = computed(() =>
	props.program.chapters.some((chapter) => chapter.status !== undefined)
)

const lessonCount = computed(() =>
	props.program.chapters.reduce(
		(sum, chapter) => sum + chapter.lessons.length,
		0
	)
)
const flat = computed(
	() =>
		props.program.chapters.length > 1 &&
		props.program.chapters.every((chapter) => chapter.lessons.length === 1)
)
const stats = computed(() =>
	[
		...(flat.value ? [] : [plural(props.program.chapters.length, CHAPTERS)]),
		plural(lessonCount.value, LESSONS),
	].join(' · ')
)

// The student's chapter opens; the rest stay folded until asked.
const first = openChapter(props.program.chapters, props.program.next_lesson)
const openChapters = ref<number[]>(first === null ? [] : [first])
// `toggle` also fires when the binding opened the chapter: only what the
// element says it is gets recorded.
const toggleChapter = (index: number, event: Event) => {
	const open = (event.target as HTMLDetailsElement).open
	if (open === openChapters.value.includes(index)) return
	openChapters.value = open
		? [...openChapters.value, index]
		: openChapters.value.filter((other) => other !== index)
}

const progressOf = (chapter: ProgramChapter) => chapterProgress(chapter)

const countOf = (chapter: ProgramChapter): string => {
	const progress = progressOf(chapter)
	if (!progress) return plural(chapter.lessons.length, LESSONS)
	return __('{0} of {1}').format(
		String(progress.passed),
		String(progress.total)
	)
}

// What the count says, in words, for a screen reader.
const countWords = (chapter: ProgramChapter): string => {
	const progress = progressOf(chapter)
	if (!progress) return plural(chapter.lessons.length, LESSONS)
	return __('Lessons completed: {0} of {1}').format(
		String(progress.passed),
		String(progress.total)
	)
}

const chapterMarkClass = (chapter: ProgramChapter, index: number): string => {
	const progress = progressOf(chapter)
	if (progress?.done) return 'bg-surface-green-2 text-ink-green-6'
	if (enrolled.value && index === first)
		return 'bg-surface-blue-2 text-ink-blue-6'
	return 'bg-surface-gray-2 text-ink-gray-7'
}

const statusOf = (lesson: ProgramLesson): LessonStatus =>
	lessonStatus(lesson, props.program.next_lesson)

// The lesson page offers the way in, or a log-in or enrolment to someone who
// cannot study yet.
const lessonUrl = (chapterIndex: number, lessonIndex: number): string =>
	router.resolve({
		name: 'Lesson',
		params: {
			courseName: props.courseName,
			chapterNumber: chapterIndex + 1,
			lessonNumber: lessonIndex + 1,
		},
	}).href
</script>
