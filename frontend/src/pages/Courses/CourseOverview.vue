<template>
	<SkeletonLoader v-if="!course.data" variant="course-page" />
	<div v-else class="p-5">
		<div
			class="flex flex-col md:flex-row items-start justify-between w-full gap-x-8 gap-y-8"
		>
			<div class="w-full md:w-2/3 space-y-10 min-w-0">
				<section class="space-y-4">
					<h1 class="text-4xl-semibold text-ink-gray-9">
						{{ course.data.title }}
					</h1>
					<div
						class="flex flex-wrap items-center gap-x-3 gap-y-2 text-ink-gray-7"
					>
						<template v-if="course.data.category">
							<router-link
								:to="{
									name: 'Courses',
									query: { category: course.data.category },
								}"
								class="flex items-center gap-1.5 font-medium hover:text-ink-gray-9"
							>
								<span class="lucide-tag size-4" />
								<span>{{
									course.data.category_label || course.data.category
								}}</span>
							</router-link>
							<span
								v-if="hasRating || showAuthors"
								class="lucide-dot size-5 text-ink-gray-7"
							/>
						</template>
						<template v-if="Number(course.data.rating) > 0">
							<div class="flex items-center gap-1">
								<LucideStar class="size-4 text-transparent fill-ink-amber-7" />
								<span class="font-medium text-ink-gray-9">{{
									formatRating(course.data.rating)
								}}</span>
								<span v-if="course.data.rating_count">
									({{ formatAmount(course.data.rating_count) }})
								</span>
							</div>
							<span
								v-if="showAuthors"
								class="lucide-dot size-5 text-ink-gray-7"
							/>
						</template>
						<div v-if="showAuthors" class="flex items-center">
							<span
								class="h-6 me-1"
								:class="{
									'avatar-group overlap': course.data.instructors.length > 1,
								}"
							>
								<UserAvatar
									v-for="instructor in course.data.instructors"
									:key="instructor.username"
									:user="instructor"
								/>
							</span>
							<CourseInstructors :instructors="course.data.instructors" />
						</div>
					</div>
					<div v-if="course.data.tags" class="flex flex-wrap gap-2">
						<Badge
							v-for="tag in course.data.tags.split(', ')"
							:key="tag"
							theme="gray"
							size="lg"
						>
							{{ tag }}
						</Badge>
					</div>
					<!-- A tester sees the course before anyone else: say so, and where
					their remarks go (learning-services#393). -->
					<div
						v-if="isTester"
						data-testid="course-tester-note"
						class="flex items-start gap-2 rounded-5 bg-surface-blue-1 px-3 py-2.5 text-p-sm text-ink-gray-8"
					>
						<span
							class="lucide-flask-conical size-4 shrink-0 mt-0.5 text-ink-blue-5"
						/>
						<span>
							{{
								course.data.published
									? __(
											"You're testing this course. If anything seems wrong or awkward, tell the agent during the session; it will pass it on to the author."
									  )
									: __(
											"The course is not published yet: you're testing it before everyone else. If anything seems wrong or awkward, tell the agent during the session; it will pass it on to the author."
									  )
							}}
						</span>
					</div>
					<p
						v-if="course.data.short_introduction"
						class="text-ink-gray-7 leading-6"
					>
						{{ course.data.short_introduction }}
					</p>
					<div class="md:hidden">
						<CourseCardOverlay :course="course" :notify="notify" :path="path" />
					</div>
				</section>

				<!-- Whom the course suits and how it goes, before anything else about
				it — when that is short; a student knows it already
				(learning-services#1007). -->
				<div
					v-if="aboutFirst"
					v-safe-html:rich="description"
					data-testid="course-about-first"
					class="ProseMirror prose prose-sm max-w-prose !whitespace-normal prose-a:text-ink-blue-6 prose-table:table-fixed prose-td:p-2 prose-th:p-2 prose-td:border prose-th:border prose-td:border-outline-gray-2 prose-th:border-outline-gray-2 prose-td:relative prose-th:relative prose-th:bg-surface-gray-2"
				/>

				<!-- The same for every course, so authors don't write it: the agent
				runs the lessons on ready-made examples
				(learning-services#1008). -->
				<p
					v-if="program && !upcoming && !course.data.membership"
					data-testid="course-no-own-case"
					class="max-w-prose text-p-base text-ink-gray-7"
				>
					{{
						__(
							'No case of your own? You can take the course just to learn the method, working through ready-made examples.'
						)
					}}
				</p>

				<!-- What the course leaves you with, right after the task it helps
				with and before how the work goes: the document is the course's
				promise, so it sits in the main column, once for every screen.
				The full list of skills has a tab of its own
				(learning-services#854). -->
				<CourseDocumentCard
					:documents="documents"
					:courseName="course.data.name"
					:enrolled="Boolean(course.data.membership)"
				/>

				<!-- A student has them on a tab, with their own standing. -->
				<CourseOutcomes
					v-if="skills.length && !upcoming && !course.data.membership"
					:skills="skills"
				/>

				<!-- An announced course shows what it will teach, not how: its
				programme is still being built (learning-services#389). -->
				<section v-if="upcoming" data-testid="course-announcement">
					<h2 class="text-3xl-semibold text-ink-gray-9 mb-4">
						{{ __('After the course you will be able to') }}
					</h2>
					<!-- Until the map answers, a placeholder: «the course is in the
					works» in its place read as a course with nothing in it
					(learning-services#391). -->
					<div
						v-if="!mapLoaded"
						data-testid="course-announcement-loading"
						class="space-y-3"
						aria-hidden="true"
					>
						<div
							v-for="width in ['w-11/12', 'w-9/12', 'w-10/12']"
							:key="width"
							class="h-4 rounded-4 bg-surface-gray-2 animate-pulse"
							:class="width"
						/>
					</div>
					<ul
						v-else-if="objectives.length"
						class="list-disc ps-5 space-y-2 text-ink-gray-8 leading-6"
					>
						<li v-for="objective in objectives" :key="objective">
							{{ objective }}
						</li>
					</ul>
					<p v-else class="text-ink-gray-5">
						{{ __('This course is coming soon.') }}
					</p>
				</section>

				<!-- The program: chapters, their lessons with each one's status, and
				a lesson's topics under it (learning-services#322, #636). Until the
				map answers, a placeholder — the outline in its place flashed and
				then gave way. Without lms_frappe_app the outline stays. -->
				<CourseChapters
					v-else-if="program"
					:key="course.data.name"
					:program="program"
					:courseName="course.data.name"
				/>
				<section
					v-else-if="!mapSettled"
					data-testid="course-program-loading"
					aria-busy="true"
				>
					<span class="sr-only">{{ __('Loading...') }}</span>
					<SkeletonLoader variant="course-outline" :count="7" />
				</section>

				<section v-else>
					<div class="flex items-baseline justify-between gap-4 mb-4">
						<h2 class="text-3xl-semibold text-ink-gray-9">
							{{ __('Course content') }}
						</h2>
						<div class="text-base text-ink-gray-5">
							{{ outlineStats }}
						</div>
					</div>
					<div class="border rounded-5 p-2">
						<SkeletonLoader
							v-if="outline.loading && !outline.data"
							variant="course-outline"
							:count="10"
						/>
						<div
							v-else-if="!hasCourseContent"
							class="flex items-center justify-center px-4 py-10 text-center"
						>
							<span class="text-sm text-ink-gray-5">
								{{ __('Course content coming soon!') }}
							</span>
						</div>
						<CourseOutline
							v-else
							:courseName="course.data.name"
							:getProgress="course.data.membership ? true : false"
							:editorLinks="isCourseAdmin"
						/>
					</div>
				</section>

				<!-- A description that only repeats the introduction above says it
				twice; an announcement page is short enough for that to show. -->
				<!-- Open to a visitor deciding on the course; folded for a student,
				who has decided (learning-services#636). -->
				<details
					v-if="
						course.data.description && !descriptionRepeatsIntro && !aboutFirst
					"
					:open="!course.data.membership"
					data-testid="course-about"
					class="group/about"
				>
					<summary
						class="flex cursor-pointer list-none items-center justify-between gap-4 rounded-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-blue-6 [&::-webkit-details-marker]:hidden"
					>
						<h2 class="text-3xl-semibold text-ink-gray-9">
							{{ __('About this course') }}
						</h2>
						<span
							class="lucide-chevron-down size-5 text-ink-gray-5 transition-transform group-open/about:rotate-180 motion-reduce:transition-none"
							aria-hidden="true"
						/>
					</summary>
					<div
						v-safe-html:rich="description"
						class="ProseMirror prose prose-sm mt-4 max-w-prose !whitespace-normal prose-a:text-ink-blue-6 prose-table:table-fixed prose-td:p-2 prose-th:p-2 prose-td:border prose-th:border prose-td:border-outline-gray-2 prose-th:border-outline-gray-2 prose-td:relative prose-th:relative prose-th:bg-surface-gray-2"
					/>
				</details>

				<!-- A review once the student has a chapter behind them, not before
				the first lesson (learning-services#636). -->
				<!-- Keyed: its «already reviewed» check is made once, for the
				membership it mounted with. -->
				<CourseReviews
					:key="`${course.data.name}-${canReview}`"
					:courseName="course.data.name"
					:avg_rating="course.data.rating"
					:membership="canReview ? course.data.membership : null"
				/>
			</div>

			<aside
				class="hidden md:flex w-80 shrink-0 flex-col space-y-6 self-start sticky top-5"
			>
				<!-- The way in; the author is in the header already
				(learning-services#326), the document in the main column
				(learning-services#854). -->
				<CourseCardOverlay :course="course" :notify="notify" :path="path" />
			</aside>
		</div>

		<RelatedCourses :courseName="course.data.name" class="mt-12" />
	</div>
</template>

<script setup lang="ts">
import { computed, inject, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { call, createResource, Badge } from 'frappe-ui'
import { formatAmount, formatRating } from '@/utils/'
import type {
	CourseDetails,
	OutlineChapter,
	Resource,
	SessionUser,
} from '@/types'
import CourseCardOverlay from '@/components/CourseCardOverlay.vue'
import CourseDocumentCard from '@/components/CourseDocumentCard.vue'
import CourseOutline from '@/components/CourseOutline.vue'
import CourseOutcomes from '@/components/CourseProgram/CourseOutcomes.vue'
import CourseChapters from '@/components/CourseProgram/CourseChapters.vue'
import SkeletonLoader from '@/components/SkeletonLoader.vue'
import CourseReviews from '@/components/CourseReviews.vue'
import CourseInstructors from '@/components/CourseInstructors.vue'
import UserAvatar from '@/components/UserAvatar.vue'
import RelatedCourses from '@/components/RelatedCourses.vue'
import { coursePath, type ProgramData } from '@/utils/courseProgram'
import {
	descriptionHtml,
	isShortDescription,
	plainText,
} from '@/utils/courseDescription'
import { isInstructorOf } from '@/utils/instructors'
import { SHOW_COURSE_AUTHORS } from '@/utils/courseAuthors'
import type { CourseMapResource } from '@/composables/useCourseMap'
import { LESSONS, SECTIONS, plural } from '@/utils/plural'

const props = defineProps<{
	course: Resource<CourseDetails | null>
	// The page asks for the map — its tabs depend on it too — and hands it
	// down (learning-services#854).
	courseMap: CourseMapResource
}>()

const user = inject<SessionUser>('$user')

const isCourseInstructor = computed<boolean>(() =>
	isInstructorOf(props.course.data?.instructors, user?.data?.username)
)

const isCourseAdmin = computed<boolean>(
	() => Boolean(user?.data?.is_moderator) || isCourseInstructor.value
)

const outline = createResource({
	url: 'lms.lms.utils.get_course_outline',
	makeParams() {
		return { course: props.course.data?.name, progress: false }
	},
	auto: false,
}) as Resource<OutlineChapter[]>

watch(
	() => props.course.data?.name,
	(name) => {
		if (name) outline.fetch()
	},
	{ immediate: true }
)

// The program needs lessons, not objectives: a lesson without them still gets
// its slide, just without the topics. No lessons — the outline's own empty state.
// The documents the course builds, from the same map (#340).
const documents = computed(() => props.courseMap.data?.data?.documents ?? [])

const skills = computed(() => props.courseMap.data?.data?.skills ?? [])

// An announced course, for anyone not enrolled in it and not managing it:
// Learning knows the flag before the map arrives, so the outline never
// flashes the lessons. Its authors keep the outline and its editor links.
const upcoming = computed<boolean>(
	() =>
		Boolean(props.course.data?.upcoming) &&
		!props.course.data?.membership &&
		!isCourseAdmin.value
)
const objectives = computed<string[]>(
	() => props.courseMap.data?.data?.objectives ?? []
)
const notify = computed<boolean>(() =>
	Boolean(props.courseMap.data?.data?.notify)
)
const mapLoaded = computed<boolean>(() => Boolean(props.courseMap.data))

// The meta line: a dot goes between items, so each item's dot shows only when
// a later item does — hiding the author left one hanging (learning-services#396).
const hasRating = computed<boolean>(() => Number(props.course.data?.rating) > 0)
const showAuthors = computed<boolean>(
	() => SHOW_COURSE_AUTHORS && Boolean(props.course.data?.instructors?.length)
)
const isTester = computed<boolean>(() =>
	Boolean(props.courseMap.data?.data?.tester)
)

const descriptionRepeatsIntro = computed<boolean>(() => {
	const intro = props.course.data?.short_introduction?.trim()
	const description = props.course.data?.description
	return Boolean(intro && description && plainText(description) === intro)
})
const aboutFirst = computed<boolean>(() => {
	const description = props.course.data?.description
	return Boolean(
		description &&
			!props.course.data?.membership &&
			!descriptionRepeatsIntro.value &&
			isShortDescription(description)
	)
})

// A guest who asked to hear of the release comes back from the login page
// with `notify=1`; the wish is carried out here, once — the card is mounted
// twice, for the phone and for the desktop (learning-services#391).
const route = useRoute()
const router = useRouter()
const releaseWish = computed<boolean>(() => route?.query?.notify === '1')

watch(
	() => [releaseWish.value, mapLoaded.value, Boolean(user?.data)],
	([wish, loaded, loggedIn]) => {
		if (!wish || !loaded || !upcoming.value) return
		const { notify: _, ...rest } = route.query
		router?.replace({ query: rest })
		if (!loggedIn || notify.value) return
		call('lms_frappe_app.api.student.notify_when_released', {
			course: props.course.data?.name,
		})
			.then(() => props.courseMap.fetch())
			.catch(() => {})
	},
	{ immediate: true }
)

const program = computed<ProgramData | null>(() => {
	const data = props.courseMap.data?.data
	return data?.chapters?.some((chapter) => chapter.lessons.length) ? data : null
})
// Answered, whatever the answer — an empty one included, or the placeholder
// would wait for good.
const mapSettled = computed<boolean>(
	() => Boolean(props.courseMap.fetched) || Boolean(props.courseMap.error)
)

// Where the student is, for the course card (learning-services#636).
const path = computed(() => (program.value ? coursePath(program.value) : null))

// Not while the map is on its way: the button came and went.
const canReview = computed<boolean>(() => {
	const membership = props.course.data?.membership
	if (!membership || !mapSettled.value) return false
	const chapters = program.value?.chapters
	if (chapters?.some((chapter) => chapter.status !== undefined))
		return chapters.some((chapter) => chapter.status === 'passed')
	// A map without chapter statuses, or none at all: Learning's own count.
	return (membership.progress ?? 0) > 0
})

// Authors write links in Markdown, and the description is shown as HTML: a
// link written so came out as its brackets (learning-services#636). Only in
// the text — never inside a tag, a link or code — and built as elements, not
// strings; the sanitizer still sees the result.
const description = computed<string>(() =>
	descriptionHtml(props.course.data?.description ?? '')
)

const outlineStats = computed(() => {
	const chapters = outline.data || []
	const lessonCount = chapters.reduce(
		(acc, c) => acc + (c.lessons?.length || 0),
		0
	)
	const parts: string[] = []
	if (chapters.length) {
		parts.push(plural(chapters.length, SECTIONS))
	}
	if (lessonCount) {
		parts.push(plural(lessonCount, LESSONS))
	}
	return parts.join(' · ')
})

const hasCourseContent = computed(() => {
	const chapters = outline.data || []
	const lessonCount = chapters.reduce(
		(acc, c) => acc + (c.lessons?.length || 0),
		0
	)
	return chapters.length > 0 && lessonCount > 0
})
</script>
