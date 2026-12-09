<template>
	<div ref="page" data-testid="document-page">
		<PageHeader :breadcrumbs="breadcrumbs">
			<template #actions>
				<button
					v-if="drawer && shown"
					ref="contentsButton"
					type="button"
					class="doc-page-control text-ink-gray-8 hover:bg-surface-gray-2"
					:aria-controls="DOC_OUTLINE_PANEL_ID"
					:aria-expanded="contentsOpen"
					@click="contentsOpen = !contentsOpen"
				>
					<span class="lucide-list size-4 shrink-0" aria-hidden="true" />
					<span class="sr-only">{{ __('Contents') }}</span>
				</button>
				<!-- Always on the page, so each new word is announced. On a phone
					a dot says it; the words stay for a screen reader. -->
				<span
					role="status"
					data-testid="save-status"
					class="flex min-w-0 items-center gap-1.5 text-p-sm"
					:class="
						status?.tone === 'failed' ? 'text-ink-red-7' : 'text-ink-gray-6'
					"
				>
					<span
						v-if="status"
						class="size-2 shrink-0 rounded-full sm:hidden"
						:class="STATUS_DOT[status.tone]"
						aria-hidden="true"
					/>
					<span v-if="status" class="sr-only truncate sm:not-sr-only">{{
						status.text
					}}</span>
				</span>
				<template v-if="shown">
					<button
						type="button"
						role="switch"
						class="doc-page-control doc-page-switch text-ink-gray-8 hover:bg-surface-gray-2"
						:aria-checked="showEmpty"
						:aria-describedby="gapCountValue ? gapCountId : undefined"
						@click="showEmpty = !showEmpty"
					>
						<span class="doc-page-track" aria-hidden="true">
							<span class="doc-page-thumb" />
						</span>
						<span class="hidden sm:inline">{{ __('Show unfilled') }}</span>
						<span class="sm:hidden">{{ __('Unfilled') }}</span>
						<span
							v-if="gapCountValue"
							class="rounded-full bg-surface-amber-2 px-1.5 text-p-xs font-medium text-ink-amber-9"
							aria-hidden="true"
							>{{ gapCountValue }}</span
						>
					</button>
					<span v-if="gapCountValue" :id="gapCountId" class="sr-only">{{
						plural(gapCountValue, UNANSWERED)
					}}</span>
					<Dropdown :options="downloads" :button="downloadButton" />
				</template>
			</template>
		</PageHeader>

		<div v-if="!session.isLoggedIn" class="p-5 text-p-base text-ink-gray-7">
			{{ __('Your documents are visible only to you.') }}
			<a href="/login?redirect-to=/lms/documents" class="underline">{{
				__('Log in')
			}}</a>
		</div>

		<div
			v-else-if="!api.showsOpened.value || loading"
			class="flex items-center justify-center p-10"
		>
			<LoadingIndicator class="size-5 text-ink-gray-5" />
		</div>

		<div v-else-if="!doc" class="p-5 text-p-base text-ink-gray-7">
			{{
				api.refusal.value?.message ||
				__(
					'This document is not available: the course is not yours or the document is gone.'
				)
			}}
			<router-link :to="{ name: 'Documents' }" class="underline">{{
				__('All documents')
			}}</router-link>
		</div>

		<!-- The contents and the sections mount and unmount together: another
			document opened shows the loader in between, so the outline watches
			the sections the page has just made, never ones it has since
			replaced under the same keys. -->
		<div
			v-else
			class="mx-auto flex w-full max-w-[78rem] gap-10 px-[18px] pb-28 sm:px-6 lg:px-8"
		>
			<aside :class="drawer ? 'hidden' : 'doc-page-aside'">
				<DocOutline
					v-model:open="contentsOpen"
					:opener="contentsButton"
					:blocks="doc.blocks"
					:current-lesson="currentLesson"
				/>
			</aside>

			<article class="min-w-0 max-w-[52rem] flex-1 pt-8 sm:pt-10">
				<header class="mb-2">
					<h1 class="doc-page-title text-ink-gray-9">{{ doc.title }}</h1>
					<p
						v-if="doc.purpose"
						class="mt-2.5 max-w-[68ch] whitespace-pre-line text-p-base text-ink-gray-7"
					>
						{{ doc.purpose }}
					</p>
					<div class="mt-5 max-w-[28rem]">
						<p class="mb-1.5 text-p-sm font-medium text-ink-gray-8">
							{{ doneText(progress) }}
						</p>
						<!-- The line says it in words; a segment a section, coloured
							by its state as in the contents. -->
						<div data-testid="progress" class="flex gap-1" aria-hidden="true">
							<span
								v-for="segment in progress.segments"
								:key="segment.key"
								class="h-1.5 flex-1 rounded-full"
								:class="STATE_DOT[segment.state]"
								:title="segment.title"
							/>
						</div>
					</div>
					<p
						class="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-p-sm text-ink-gray-6"
					>
						<router-link
							:to="{ name: 'CourseDetail', params: { courseName } }"
							class="doc-page-link text-ink-gray-7"
							>{{ courseTitle }}</router-link
						>
						<template v-if="changed">
							<span aria-hidden="true">·</span>
							<span>{{ changed }}</span>
						</template>
						<template v-if="readers">
							<span aria-hidden="true">·</span>
							<span
								class="flex items-center gap-1"
								data-testid="document-readers"
							>
								<span
									class="lucide-eye size-3.5 shrink-0"
									aria-hidden="true"
								/>{{ readers }}
							</span>
						</template>
					</p>
				</header>

				<GapsPanel
					v-if="showEmpty"
					class="mt-8"
					:gaps="gaps"
					:blocks="doc.blocks"
					:editor="editor"
				/>

				<DocSection
					v-for="(block, i) in doc.blocks"
					:key="block.key"
					:ref="(section) => keepSection(block.key, section)"
					:block="block"
					:number="i + 1"
					:document-title="doc.title"
					:lesson="lessonOf(block)"
					:current-lesson="currentLesson"
					:next="block.key === nextSection"
					:show-empty="showEmpty"
					:editor="editor"
					:api="api"
					@removed="onRemoved"
					@discarded="onDiscarded"
				/>
			</article>
		</div>

		<DocUndoToast
			:offer="offer"
			:blocked="drawer && contentsOpen"
			@close="offer = null"
		/>
	</div>
</template>

<script setup lang="ts">
import { computed, h, nextTick, ref, toRef, useId, watch } from 'vue'
import {
	onBeforeRouteLeave,
	onBeforeRouteUpdate,
	useRoute,
	type RouteLocationNormalized,
} from 'vue-router'
import { useEventListener } from '@vueuse/core'
import {
	createResource,
	Dropdown,
	LoadingIndicator,
	toast,
	usePageMeta,
} from 'frappe-ui'
import PageHeader from '@/components/Layouts/PageHeader.vue'
import DocOutline, {
	DOC_OUTLINE_PANEL_ID,
} from '@/components/Documents/DocOutline.vue'
import DocSection, {
	type SectionRemoved,
} from '@/components/Documents/DocSection.vue'
import DocUndoToast, {
	type UndoOffer,
} from '@/components/Documents/DocUndoToast.vue'
import GapsPanel from '@/components/Documents/GapsPanel.vue'
import { useDocument } from '@/composables/useDocument'
import { answerFieldId, useAnswerEditor } from '@/composables/useAnswerEditor'
import { useContentsDrawer } from '@/composables/useDocumentContents'
import { useSpace, type Space } from '@/stores/space'
import { documentReaders, withSpace } from '@/utils/space'
// @ts-expect-error stores/session.js has no type declarations yet
import { sessionStore } from '@/stores/session'
import { useScreenSize } from '@/utils/composables'
import { pageLang } from '@/utils/lang'
import { plural } from '@/utils/plural'
import { changedAt } from '@/utils/documentList'
import { isMany, type DocBlock } from '@/utils/documentTable'
import {
	documentGaps,
	documentProgress,
	doneText,
	gapCount,
	nextEmptySection,
	recordAnchor,
	recordsOf,
	sectionAnchor,
	STATE_DOT,
	UNANSWERED,
} from '@/utils/documentView'

// The course document read whole (learning-services#920, design §1–§3): its
// head, then every section in order, each answer edited in place on click.
// The header says how the last save went, shows the empty answers on demand
// with the gaps listed above the sections, and downloads the document. The
// address may name a section (`view`, `#section-…`, `#block-…`) or a record
// (`#record-…`): the page opens there.

const props = defineProps<{
	courseName: string
	artifact: string
	view?: string
}>()

const session = sessionStore()
const { isMobile } = useScreenSize()
const drawer = useContentsDrawer()
const route = useRoute()
const api = useDocument(toRef(props, 'courseName'), toRef(props, 'artifact'))
const editor = useAnswerEditor(api)
const doc = api.document

// Who else reads this document — said on the document itself, so a learner in
// a company knows before writing (learning-services#132, #347). Only to someone
// with an organization: a private learner has nothing to be told.
const spaces = useSpace()
const readers = computed(() => {
	if (!spaces.hasOrganizations || !api.space.value) return ''
	const space = spaces.spaces.find((item: Space) => item.id === api.space.value)
	return space ? documentReaders(space) : ''
})

// The course's lessons — titles, numbers, the one the student is on — come
// from the course map; the document names lessons by id only.
const courseMap = createResource({
	url: 'lms_frappe_app.api.public.course_map',
	method: 'GET',
	makeParams: () =>
		withSpace(
			{ course: props.courseName },
			api.space.value ?? spaces.paramFor(props.courseName)
		),
	auto: false,
})
// Once the spaces are known, as the document itself waits for them: asked
// earlier, the map went out without the chosen space (learning-services#382).
watch(
	() => props.courseName,
	() => {
		spaces
			.load()
			.then(() => courseMap.fetch())
			.catch(() => {})
	},
	{ immediate: true }
)
type MapLesson = { id: string; number: number; title: string }
const mapData = computed(
	() =>
		(
			courseMap.data as {
				data?: {
					title?: string
					next_lesson?: string | null
					chapters?: { lessons: MapLesson[] }[]
				}
			} | null
		)?.data
)
const courseTitle = computed(() => mapData.value?.title ?? props.courseName)
const lessons = computed(() =>
	(mapData.value?.chapters ?? []).flatMap((chapter, c) =>
		chapter.lessons.map((l, i) => ({
			id: l.id,
			number: l.number,
			title: l.title,
			chapter: c + 1,
			index: i + 1,
		}))
	)
)
const currentLesson = computed(() => mapData.value?.next_lesson ?? null)

// The lesson lines come with the map: shown before it, the sections would
// move under the reader as it lands.
const loading = computed(
	() =>
		(api.resource.loading && !doc.value) ||
		(courseMap.loading && !mapData.value)
)
const shown = computed(
	() =>
		session.isLoggedIn && api.showsOpened.value && !!doc.value && !loading.value
)

function lessonOf(block: DocBlock) {
	const lesson = lessons.value.find((l) => l.id === block.lesson)
	return lesson
		? {
				number: lesson.number,
				title: lesson.title,
				route: {
					name: 'Lesson',
					params: {
						courseName: props.courseName,
						chapterNumber: lesson.chapter,
						lessonNumber: lesson.index,
					},
				},
		  }
		: null
}

const blocks = computed(() => doc.value?.blocks ?? [])
const gaps = computed(() => documentGaps(blocks.value))
const gapCountValue = computed(() => gapCount(gaps.value))
const gapCountId = useId()
const progress = computed(() => documentProgress(blocks.value))
const nextSection = computed(() => nextEmptySection(blocks.value))
const changed = computed(() => changedAt(doc.value?.modified)?.full ?? '')

const showEmpty = ref(false)
const contentsOpen = ref(false)
const contentsButton = ref<HTMLButtonElement | null>(null)

// ---------------------------------------------------------------- status
//
// «Saved at 14:32» once the server took the student's write, «The agent
// wrote at 14:33» once a read finds the document changed by someone else,
// «Not saved» when a write was refused or never answered (design §3.2). A
// refused text still waiting for «Try again» keeps «Not saved»: the agent
// writing elsewhere does not save it.

type Tone = 'busy' | 'saved' | 'failed'
const STATUS_DOT: Record<Tone, string> = {
	busy: 'bg-surface-gray-5',
	saved: 'bg-surface-teal-7',
	failed: 'bg-surface-red-7',
}

const stamp = ref<{ time: string; kind: 'saved' | 'agent' | 'failed' } | null>(
	null
)
const clock = (d: Date) =>
	d.toLocaleTimeString(pageLang(), { timeStyle: 'short' })
watch(
	() => api.lastWrite.value,
	(write) => {
		if (write)
			stamp.value = {
				time: clock(write.at),
				kind: write.ok ? 'saved' : 'failed',
			}
	}
)
// A read that lands during the student's save does not speak for it: the
// save's outcome is what the header owes them when it ends.
watch(
	() => api.updatedAt.value,
	(at) => {
		if (at && !api.saving.value)
			stamp.value = { time: clock(at), kind: 'agent' }
	}
)
// Another document opened in the same page: the last one's stamp is not its.
watch(
	[() => props.courseName, () => props.artifact],
	() => (stamp.value = null)
)

const status = computed<{ text: string; tone: Tone } | null>(() => {
	if (api.saving.value) return { text: __('Saving…'), tone: 'busy' }
	const refused = Object.keys(editor.failed.value).length > 0
	if (stamp.value?.kind === 'failed' || refused)
		return { text: __('Not saved'), tone: 'failed' }
	if (!stamp.value) return null
	return stamp.value.kind === 'agent'
		? {
				text: __('The agent wrote at {0}').format(stamp.value.time),
				tone: 'saved',
		  }
		: { text: __('Saved at {0}').format(stamp.value.time), tone: 'saved' }
})

const downloads = computed(() => [
	{
		label: __('Excel workbook (.xlsx)'),
		icon: 'sheet',
		onClick: () => (window.location.href = api.downloadUrl('xlsx')),
	},
	{
		label: __('Markdown (.md)'),
		icon: 'file-text',
		onClick: () => (window.location.href = api.downloadUrl('md')),
	},
])
// On a phone the header holds the contents, the status and the switch too:
// the icon alone, named by its label.
const downloadButton = computed(() =>
	isMobile.value
		? { icon: 'download', label: __('Download'), variant: 'subtle' }
		: { label: __('Download'), iconLeft: 'download', variant: 'subtle' }
)

// ---------------------------------------------------------------- «Return»
//
// One offer at a time for the page (design §3.5): a record deleted, an edit
// discarded. A newer one takes the last one's place; another document opened
// takes it away, as its «Return» would land in the wrong document.

const offer = ref<UndoOffer | null>(null)
let offers = 0
let round = 0
watch(
	() => api.showsOpened.value,
	(opened) => {
		if (opened) return
		round++
		offer.value = null
	},
	{ flush: 'sync' }
)

function offerBack(message: string, onReturn: UndoOffer['onReturn']) {
	offer.value = { id: ++offers, message, onReturn }
}

/**
 * The open answer in conflict with the agent kept another from opening: the
 * student lands on the choice to make first, as the gaps panel does.
 */
function toConflict() {
	const open = editor.editing.value
	if (open === null || editor.conflict.value === null) return
	document.getElementById(answerFieldId(open))?.focus()
}

/** Offered only once the server took the deletion: before it, nothing is gone. */
function onRemoved(entry: SectionRemoved) {
	const begun = round
	void entry.deleted.then((gone) => {
		if (!gone || begun !== round) return
		offerBack(__('Record “{0}” deleted').format(entry.title), () => {
			void entry.restore()
		})
	})
}

/**
 * Brings the draft back. Another answer in conflict with the agent holds it
 * back until the student chooses there: the offer stays for after that, the
 * focus on the choice.
 */
function onDiscarded(handle: { undo: () => boolean }) {
	offerBack(__('Edit discarded'), () => {
		if (handle.undo() || editor.conflict.value === null) return true
		toConflict()
		return false
	})
}

// A text typed into a record deleted meanwhile — from another tab, or by the
// agent — has nowhere to be written: the student is given it to keep. As a
// node, not a string: a string toast is read as HTML.
watch(
	() => editor.dropped.value.length,
	(count) => {
		if (!count) return
		for (const { text } of editor.dropped.value)
			if (text.trim())
				toast.error(
					h(
						'span',
						__(
							'This record was deleted while you were writing. Your text: “{0}”'
						).format(text)
					),
					{ duration: 20000 }
				)
		editor.clearDropped()
	}
)

// ---------------------------------------------------------------- address
//
// The section or record the address names, scrolled to once the document is
// on the page, and again when the address changes while it is: the lesson's
// link to its section (`view`), a link to a section or record copied from the
// contents, the old `#block-…`. A record in a collapsed card opens it. What
// the page does not know opens it at the top.

type SectionView = InstanceType<typeof DocSection>
const sectionViews = new Map<string, SectionView>()
function keepSection(key: string, section: unknown) {
	if (section) sectionViews.set(key, section as SectionView)
	else sectionViews.delete(key)
}

function sectionElement(key: string): HTMLElement | null {
	if (!blocks.value.some((b) => b.key === key)) return null
	return document.getElementById(sectionAnchor(key))
}

/**
 * The fragment first: a link copied from the contents keeps the path it was
 * copied on, a section the lesson opened the page at.
 */
function addressed(): HTMLElement | null {
	const fragment = fromFragment()
	if (fragment) return fragment
	return props.view ? sectionElement(props.view) : null
}

function fromFragment(): HTMLElement | null {
	let hash: string
	try {
		hash = decodeURIComponent(route.hash.slice(1))
	} catch {
		return null
	}
	if (hash.startsWith('block-')) return sectionElement(hash.slice(6))
	if (hash.startsWith('section-')) return sectionElement(hash.slice(8))
	if (!hash.startsWith('record-')) return null
	for (const block of blocks.value) {
		if (!isMany(block)) continue
		const record = recordsOf(block).find(
			(r) => recordAnchor(block.key, r.id) === hash
		)
		if (!record) continue
		return sectionViews.get(block.key)?.reveal(record.id)
			? document.getElementById(hash)
			: sectionElement(block.key)
	}
	return null
}

const page = ref<HTMLElement | null>(null)

async function land() {
	const target = addressed()
	// The page is kept from one address to the next: with no place named,
	// the top, not where the last address left the reader.
	if (!target) return page.value?.scrollIntoView({ block: 'start' })
	// A card opened for it shows with the next render.
	await nextTick()
	if (target.isConnected) target.scrollIntoView({ block: 'start' })
}

watch(
	[shown, () => props.view, () => route.hash],
	([now]) => {
		if (now) void land()
	},
	{ flush: 'post' }
)

// ---------------------------------------------------------------- leaving
//
// Leaving the document — a link, «Back», another document — saves the open
// answer first, and waits a while for writes on their way. What is still not
// saved then — a refused text, an answer in conflict with the agent, a write
// that has not come back — is the student's to give up: the page asks.
// Closing the tab cannot wait for a write, so the browser asks, and only
// when there is something to lose.

/** The save and the writes in flight, waited for no longer than this. */
const LEAVE_WAIT_MS = 8000

/** The open answer saved and the writes landed, or the wait over. */
function settled(): Promise<void> {
	return new Promise((resolve) => {
		let over = false
		let stop: (() => void) | null = null
		const timer = setTimeout(done, LEAVE_WAIT_MS)
		function done() {
			over = true
			clearTimeout(timer)
			stop?.()
			resolve()
		}
		const saved =
			editor.editing.value !== null ? editor.save() : Promise.resolve(true)
		void saved.then(() => {
			if (over) return
			const busy = () => api.saving.value || editor.settling.value
			if (!busy()) return done()
			stop = watch(busy, (still) => {
				if (!still) done()
			})
		})
	})
}

async function mayLeave(): Promise<boolean> {
	await settled()
	if (!editor.unsaved.value && !api.saving.value && !editor.settling.value)
		return true
	return window.confirm(
		__('Some of your text is not saved. Leave the page anyway?')
	)
}

const sameDocument = (
	to: RouteLocationNormalized,
	from: RouteLocationNormalized
) =>
	to.params.courseName === from.params.courseName &&
	to.params.artifact === from.params.artifact

onBeforeRouteLeave(() => mayLeave())
onBeforeRouteUpdate((to, from) => sameDocument(to, from) || mayLeave())

useEventListener(window, 'beforeunload', (event: BeforeUnloadEvent) => {
	if (!editor.unsaved.value && !api.saving.value) return
	event.preventDefault()
	event.returnValue = ''
})

const breadcrumbs = computed(() => [
	{ label: __('My documents'), route: { name: 'Documents' } },
	{ label: doc.value?.title ?? __('Document') },
])

usePageMeta(() => ({
	title: doc.value?.title || __('My documents'),
}))
</script>

<style scoped>
.doc-page-aside {
	position: sticky;
	top: var(--header-frame-h);
	flex-shrink: 0;
	align-self: flex-start;
	width: 15rem;
	max-height: calc(100vh - var(--header-frame-h));
	padding-top: 2.5rem;
	padding-bottom: 1.5rem;
	overflow-y: auto;
	overscroll-behavior: contain;
}

.doc-page-title {
	font-family: 'Literata', Georgia, serif;
	font-size: clamp(1.875rem, 1.5rem + 1.5vw, 2.5rem);
	font-weight: 500;
	line-height: 1.15;
	text-wrap: balance;
}

.doc-page-link {
	text-decoration: underline;
	text-decoration-color: var(--outline-gray-3);
	text-underline-offset: 3px;
}

.doc-page-link:hover {
	color: var(--ink-gray-9);
}

.doc-page-control {
	display: inline-flex;
	gap: 0.5rem;
	align-items: center;
	min-width: 2.5rem;
	min-height: 2.5rem;
	padding: 0 0.625rem;
	border-radius: 0.5rem;
	font-size: 0.875rem;
	white-space: nowrap;
}

.doc-page-track {
	display: inline-flex;
	align-items: center;
	width: 1.75rem;
	height: 1rem;
	padding: 2px;
	border-radius: 9999px;
	background-color: var(--surface-gray-4);
	transition: background-color 0.15s ease;
}

.doc-page-thumb {
	width: 0.75rem;
	height: 0.75rem;
	border-radius: 9999px;
	background-color: var(--surface-base);
	transition: transform 0.15s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.doc-page-switch[aria-checked='true'] .doc-page-track {
	background-color: var(--surface-blue-6);
}

.doc-page-switch[aria-checked='true'] .doc-page-thumb {
	transform: translateX(0.75rem);
}

[dir='rtl'] .doc-page-switch[aria-checked='true'] .doc-page-thumb {
	transform: translateX(-0.75rem);
}

@media (prefers-reduced-motion: reduce) {
	.doc-page-track,
	.doc-page-thumb {
		transition: none;
	}
}

.doc-page-control:focus-visible,
.doc-page-link:focus-visible {
	outline: 2px solid var(--outline-blue-6);
	outline-offset: 2px;
}
</style>
