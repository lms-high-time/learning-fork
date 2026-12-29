<template>
	<div>
		<div class="mt-10 space-y-10">
			<UpcomingEvaluations :forHome="true" />
			<div v-if="myLiveClasses.data?.length">
				<h2 class="font-semibold text-md mb-3 text-ink-gray-9">
					{{ __('Upcoming Live Classes') }}
				</h2>
				<div class="grid grid-cols-1 md:grid-cols-4 gap-5">
					<div
						v-for="cls in myLiveClasses.data"
						:key="cls.name"
						class="border rounded-5 hover:border-outline-gray-3 p-3"
					>
						<div class="font-semibold text-ink-gray-9 leading-5 mb-1">
							{{ cls.title }}
						</div>
						<div class="text-ink-gray-5 leading-5 mb-4">
							{{ cls.description }}
						</div>
						<LiveClassCard
							:cls="cls"
							class="space-y-4"
							ended-class="text-ink-amber-7"
						/>
					</div>
				</div>
			</div>
		</div>

		<div v-if="homeCourses.length" class="mt-10">
			<div class="flex items-center justify-between mb-3">
				<h2 class="font-semibold text-md text-ink-gray-9">
					{{
						homeCourses[0].membership
							? __('My Courses')
							: __('Our Popular Courses')
					}}
				</h2>
				<router-link
					:to="{
						name: 'Courses',
					}"
				>
					<span class="flex items-center gap-x-1 text-ink-gray-5 text-xs">
						<span>
							{{ __('See all') }}
						</span>
						<span class="lucide-move-right size-3 rtl:rotate-180" />
					</span>
				</router-link>
			</div>
			<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
				<router-link
					v-for="course in homeCourses"
					:key="course.name"
					:to="{ name: 'CourseDetail', params: { courseName: course.name } }"
				>
					<CourseCard :course="course" />
				</router-link>
			</div>
		</div>

		<div v-if="myBatches.data?.length" class="mt-10">
			<div class="flex items-center justify-between mb-3">
				<h2 class="font-semibold text-md text-ink-gray-9">
					{{
						myBatches.data?.[0].is_student
							? __('My Batches')
							: __('Our Upcoming Batches')
					}}
				</h2>
				<router-link
					:to="{
						name: 'Batches',
					}"
				>
					<span class="flex items-center gap-x-1 text-ink-gray-5 text-xs">
						<span>
							{{ __('See all') }}
						</span>
						<span class="lucide-move-right size-3 rtl:rotate-180" />
					</span>
				</router-link>
			</div>
			<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
				<router-link
					v-for="batch in myBatches.data"
					:key="batch.name"
					:to="{ name: 'BatchDetail', params: { batchName: batch.name } }"
				>
					<BatchCard :batch="batch" />
				</router-link>
			</div>
		</div>
	</div>
</template>
<script setup lang="ts">
import { computed, inject, onMounted } from 'vue'
import { useSpace } from '@/stores/space'
import { createResource, Tooltip } from 'frappe-ui'
import { formatTime } from '@/utils'
import CourseCard from '@/components/CourseCard.vue'
import BatchCard from '@/pages/Batches/components/BatchCard.vue'
import UpcomingEvaluations from '@/components/UpcomingEvaluations.vue'
import LiveClassCard from '@/pages/Home/LiveClassCard.vue'

const user = inject<any>('$user')

const props = defineProps<{
	myLiveClasses: any
}>()

const myCourses = createResource({
	url: 'lms.lms.api.get_my_courses',
	auto: false,
})

// In an organization's space the home shows its courses, not the latest three
// of everything (learning-services#347). `get_courses` rather than our own list:
// it answers with the card fields CourseCard draws.
const spaceCourses = createResource({
	url: 'lms.lms.utils.get_courses',
	auto: false,
})

const space = useSpace()

onMounted(async () => {
	await space.load()
	if (!space.isOrganization) return myCourses.reload()
	const ids = space.myCourseIds
	// An empty `in` is invalid SQL; an organization with no courses yet simply
	// has nothing to show.
	if (!ids.length) return
	spaceCourses.reload({ filters: { name: ['in', ids] }, limit_page_length: 3 })
})

const homeCourses = computed<any[]>(
	() => (space.isOrganization ? spaceCourses.data : myCourses.data) ?? []
)

const myBatches = createResource({
	url: 'lms.lms.api.get_my_batches',
	auto: true,
})
</script>
