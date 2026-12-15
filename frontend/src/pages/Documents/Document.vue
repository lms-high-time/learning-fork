<template>
	<!-- Positioned: its `.sr-only` words are, and with no positioned box up
		to the app's scrolling main they would hang off the root and scroll
		the whole app — the sidebar and this header with it. -->
	<div ref="page" data-testid="document-page" class="relative">
		<PageHeader class="doc-page-header" :breadcrumbs="breadcrumbs">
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
				<!-- Always on the page, so each new word is announced. In a short
					header a sign says it, the words stay for a screen reader and a
					hover: a dot, and for «Not saved» a mark of another shape, so
					the failure is not told by colour alone. -->
				<span
					role="status"
					data-testid="save-status"
					class="flex min-w-0 items-center gap-1.5 text-p-sm"
					:class="
						status?.tone === 'failed' ? 'text-ink-red-7' : 'text-ink-gray-6'
					"
					:title="compact ? status?.text : undefined"
				>
					<template v-if="status && compact">
						<span
							v-if="status.tone === 'failed'"
							class="lucide-circle-alert size-4 shrink-0"
							aria-hidden="true"
						/>
						<span
							v-else
							class="size-2 shrink-0 rounded-full"
							:class="STATUS_DOT[status.tone]"
							aria-hidden="true"
						/>
					</template>
					<span v-if="status" :class="compact ? 'sr-only' : 'truncate'">{{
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
						<span v-if="compact">{{ __('Unfilled') }}</span>
						<span v-else>{{ __('Show unfilled') }}</span>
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
					<!-- To the sheet as its recipient sees it, and its files: a link,
						so leaving saves the open answer as any link out does, and
						the preview shows it. In a short header «PDF», its name in
						full for a screen reader. -->
					<Button
						variant="solid"
						data-testid="preview-button"
						:route="previewRoute"
						:aria-label="__('Preview and PDF')"
					>
						<template #prefix>
							<span class="lucide-file-text size-4" aria-hidden="true" />
						</template>
						{{ compact ? __('PDF') : __('Preview and PDF') }}
					</Button>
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
			replaced under the same keys. 16px at the sides on a phone: an
			answer's line there is short already (#960). -->
		<div
			v-else
			class="mx-auto flex w-full max-w-[78rem] gap-10 px-4 pb-28 sm:px-6 lg:px-8"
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
					<h1
						ref="title"
						tabindex="-1"
						class="doc-page-title text-ink-gray-9 focus:outline-none"
					>
						{{ doc.title }}
					</h1>
					<p
						v-if="doc.purpose"
						class="mt-2.5 max-w-[68ch] whitespace-pre-line text-p-base text-ink-gray-7"
					>
						{{ doc.purpose }}
					</p>
					<DocProgress :progress="progress" class="mt-5 max-w-[28rem]" />
					<div class="doc-page-meta text-p-sm text-ink-gray-6">
						<p data-testid="document-meta" class="doc-page-meta-line">
							<span class="doc-page-meta-item">
								<router-link
									:to="{ name: 'CourseDetail', params: { courseName } }"
									class="doc-page-link text-ink-gray-7"
									>{{ courseTitle }}</router-link
								>
							</span>
							<span v-if="changed" class="doc-page-meta-item">{{
								changed
							}}</span>
							<span
								v-if="readers"
								class="doc-page-meta-item flex items-center gap-1"
								data-testid="document-readers"
							>
								<span
									class="lucide-eye size-3.5 shrink-0"
									aria-hidden="true"
								/>{{ readers }}
							</span>
						</p>
					</div>
				</header>

				<!-- What the agent wrote since the student last looked (design
					§1): taken one by one, each loses its mark; «Mark as seen»
					takes them all. -->
				<section
					v-if="news.count.value"
					class="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-lg bg-surface-blue-1 px-4 py-3.5"
					:aria-labelledby="newsId"
					data-testid="agent-news"
				>
					<p
						:id="newsId"
						class="min-w-[15rem] flex-1 text-p-base text-ink-blue-9"
					>
						{{ plural(news.count.value, AGENT_NEWS) }}
					</p>
					<div class="flex flex-wrap gap-2">
						<button
							type="button"
							class="doc-page-control bg-surface-blue-8 text-ink-blue-1 hover:bg-surface-blue-9"
							:aria-keyshortcuts="NEXT_NEW_KEYS"
							:aria-describedby="newsKeysId"
							@click="showNextNew"
						>
							{{ __('Show one by one') }}
						</button>
						<span :id="newsKeysId" class="sr-only">{{
							__('Next answer: {0}').format(nextNewShortcut)
						}}</span>
						<button
							type="button"
							class="doc-page-control border border-outline-blue-2 bg-surface-base text-ink-blue-9 hover:bg-surface-blue-2"
							:aria-disabled="news.marking.value || undefined"
							@click="markNewSeen()"
						>
							{{ __('Mark as seen') }}
						</button>
					</div>
				</section>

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
					:place="place"
					:lesson="lessonOf(block)"
					:current-lesson="currentLesson"
					:next="block.key === nextSection"
					:show-empty="showEmpty"
					:editor="editor"
					:api="api"
					:marked="news.marked.value"
					@removed="onRemoved"
					@discarded="onDiscarded"
				/>

				<!-- Taken one by one, the next step stays in reach: the banner
					is at the head, far above the answer just shown. -->
				<DocNewsBar
					v-if="news.stepping.value"
					:count="news.count.value"
					:marking="news.marking.value"
					@next="showNextNew"
					@seen="markNewSeen(true)"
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
import { useEventListener, useResizeObserver } from '@vueuse/core'
import { useRoute } from 'vue-router'
import { reachAnchor } from '@/utils/reachAnchor'
import {
	inDialog,
	isNextNew,
	NEXT_NEW_KEYS,
	nextNewShortcut,
	typing,
} from '@/utils/pageShortcut'
import {
	Button,
	createResource,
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
import DocProgress from '@/components/Documents/DocProgress.vue'
import DocNewsBar from '@/components/Documents/DocNewsBar.vue'
import { useDocument } from '@/composables/useDocument'
import { useAgentNews } from '@/composables/useAgentNews'
import {
	answerBoxId,
	parseAnswerId,
	useAnswerEditor,
} from '@/composables/useAnswerEditor'
import { useContentsDrawer } from '@/composables/useDocumentContents'
import { useLeavePrompt } from '@/composables/useLeavePrompt'
import { useSaveStatus, type SaveTone } from '@/composables/useSaveStatus'
import { useSpace, type Space } from '@/stores/space'
import { documentReaders, withSpace } from '@/utils/space'
// @ts-expect-error stores/session.js has no type declarations yet
import { sessionStore } from '@/stores/session'
import { plural } from '@/utils/plural'
import { changedAt } from '@/utils/documentList'
import { isMany, type DocBlock } from '@/utils/documentTable'
import {
	AGENT_NEWS,
	documentGaps,
	documentProgress,
	gapCount,
	nextEmptySection,
	recordAnchor,
	recordsOf,
	sectionAnchor,
	UNANSWERED,
} from '@/utils/documentView'

// The course document read whole (learning-services#920, design §1–§3): its
// head, then every section in order, each answer edited in place on click.
// The header says how the last save went, shows the empty answers on demand
// with the gaps listed above the sections, and leads to the document's
// preview, where it is downloaded (learning-services#949). The
// address may name a section (`view`, `#section-…`, `#block-…`) or a record
// (`#record-…`): the page opens there.

/**
 * Narrower than this, the header says it short (px of the page's width).
 * Was 800 with «Download»; «Preview and PDF» is some 75px wider, and the
 * breadcrumbs keep the room they had (measured on the stand: at 804px the
 * title was already cut).
 */
const COMPACT_BELOW = 880

const props = defineProps<{
	courseName: string
	artifact: string
	view?: string
}>()

const session = sessionStore()
const drawer = useContentsDrawer()
const route = useRoute()
// The space the address names: a link the agent sent back leads to the copy
// it wrote in, whichever space the switcher is on (learning-services#961).
const namedSpace = computed(() => {
	const space = route.query.space
	return typeof space === 'string' && space ? space : undefined
})
const api = useDocument(
	toRef(props, 'courseName'),
	toRef(props, 'artifact'),
	namedSpace
)
const editor = useAnswerEditor(api)
const doc = api.document
const news = useAgentNews(
	api,
	toRef(props, 'courseName'),
	toRef(props, 'artifact')
)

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
			api.space.value ?? namedSpace.value ?? spaces.paramFor(props.courseName)
		),
	auto: false,
})
type MapLesson = { id: string; number: number; title: string }
type CourseMapData = {
	title?: string
	next_lesson?: string | null
	chapters?: { lessons: MapLesson[] }[]
}
// Once the spaces are known, as the document itself waits for them: asked
// earlier, the map went out without the chosen space (learning-services#382).
// The page is kept from one course's document to another's: the map shown is
// the one the latest request answered, kept here rather than read off the
// resource, which a slower earlier request may still overwrite. Null until
// that request settles: the page waits for it. A map that failed still lets
// the document open, without its lessons.
const courseMapAnswer = ref<{ data: CourseMapData | null } | null>(null)
let mapAsks = 0
watch(
	() => props.courseName,
	() => {
		const ask = ++mapAsks
		courseMapAnswer.value = null
		spaces
			.load()
			.then(() => courseMap.fetch())
			.then(
				(answer) => (answer as { data?: CourseMapData } | null)?.data ?? null,
				() => null
			)
			.then((data) => {
				if (ask === mapAsks) courseMapAnswer.value = { data }
			})
	},
	{ immediate: true }
)
const mapData = computed(() => courseMapAnswer.value?.data ?? undefined)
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

// The document as a request to the agent names it (learning-services#961):
// in words, and as the tools take it — in the space the page read.
const place = computed(() => ({
	course: props.courseName,
	courseTitle: courseTitle.value,
	artifact: props.artifact,
	documentTitle: doc.value?.title ?? '',
	space: api.space.value ?? null,
}))

// The lesson lines come with the map: shown before it, the sections would
// move under the reader as it lands.
const loading = computed(
	() => (api.resource.loading && !doc.value) || courseMapAnswer.value === null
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

// The header's word on the last save (design §3.2), a dot for it on a phone.
const { status } = useSaveStatus(api, editor)
const STATUS_DOT: Record<SaveTone, string> = {
	busy: 'bg-surface-gray-5',
	saved: 'bg-surface-teal-7',
	failed: 'bg-surface-red-7',
}

// No space in the address, unless this page's names one: the preview
// chooses it as this page does, so a kept address cannot hold one the
// student has since switched away from — and a space the address named
// (a link from the agent) goes on with it, the preview showing this copy.
const previewRoute = computed(() => ({
	name: 'DocumentPreview',
	params: { courseName: props.courseName, artifact: props.artifact },
	...(namedSpace.value ? { query: { space: namedSpace.value } } : {}),
}))
// The header says it short — «Unfilled», the status as a dot, the preview as
// «PDF» — when the page is narrow, not the window:
// beside the sidebar a tablet leaves the page some 540px, and the long words
// pushed the breadcrumbs under the buttons. Measured before the first paint;
// unmeasured, as with no ResizeObserver, it says it all.
const page = ref<HTMLElement | null>(null)
const pageWidth = ref(Infinity)
useResizeObserver(page, ([entry]) => {
	pageWidth.value = entry.contentRect.width
})
const compact = computed(() => pageWidth.value < COMPACT_BELOW)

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
		// Nor does the contents panel stay out over the next document.
		contentsOpen.value = false
	},
	{ flush: 'sync' }
)

function offerBack(
	message: string,
	onReturn: UndoOffer['onReturn'],
	action?: string
) {
	offer.value = { id: ++offers, message, onReturn, action }
}

/** Offered only once the server took the deletion: before it, nothing is gone. */
function onRemoved(entry: SectionRemoved) {
	const begun = round
	void entry.deleted.then((gone) => {
		if (!gone || begun !== round) return
		offerReturn(entry, __('Record “{0}” deleted').format(entry.title))
	})
}

/**
 * The offer goes as it is taken, and the return may fail on its way (the
 * row refused, no connection): the record is offered again, its values kept,
 * for as long as the section it was deleted from is on the page. The news is
 * newer than any offer made meanwhile, so it takes that one's place.
 */
function offerReturn(entry: SectionRemoved, message: string, action?: string) {
	offerBack(
		message,
		() => {
			const begun = round
			void entry.restore().then((back) => {
				if (back || begun !== round || !entry.retryable()) return
				offerReturn(
					entry,
					__('Record “{0}” did not come back').format(entry.title),
					__('Try again')
				)
			})
		},
		action
	)
}

/**
 * Brings the draft back. Another answer in conflict with the agent holds it
 * back until the student chooses there: the offer stays for after that, the
 * focus on the choice.
 */
function onDiscarded(handle: { undo: () => boolean }) {
	offerBack(__('Edit discarded'), () => {
		if (handle.undo() || editor.conflict.value === null) return true
		editor.toConflict()
		return false
	})
}

// A text typed into a record deleted meanwhile — from another tab, or by the
// agent — has nowhere to be written: the student is given it to keep. The
// toast is the only place the text is left, so it stays until the student
// closes it; a long text scrolls within it, the close button in view. As a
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
						{
							class:
								'block max-h-[40vh] overflow-y-auto whitespace-pre-line break-words',
						},
						__(
							'This record was deleted while you were writing. Your text: “{0}”'
						).format(text)
					),
					{ duration: Infinity, closeButton: true }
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

async function land() {
	const target = addressed()
	// The page is kept from one address to the next: with no place named,
	// the top, not where the last address left the reader.
	if (!target) return page.value?.scrollIntoView({ block: 'start' })
	// A card opened for it shows with the next render. The focus goes with
	// the reader, as from the contents — not out of an answer the student is
	// writing in, which leaving would save under their hands. At once rather
	// than smoothly: the page has just opened there.
	await nextTick()
	if (!target.isConnected) return
	if (editor.editing.value !== null)
		target.scrollIntoView({ behavior: 'auto', block: 'start' })
	else reachAnchor(target, { behavior: 'auto' })
}

watch(
	[shown, () => props.view, () => route.hash],
	([now]) => {
		if (now) void land()
	},
	{ flush: 'post' }
)

// ---------------------------------------------------------------- news
//
// «Show one by one» takes the reader to the next answer the agent wrote, in
// document order, as the contents and the address do: a collapsed card opens
// for it, the focus goes to the answer, whose mark goes. From the first one
// on, a bar at the bottom of the screen offers the next step and «Mark as
// seen», so the reader need not scroll back to the banner. After the last
// one the document is marked seen: the student has been shown all of it.
// «Mark as seen» leaves the focus on the title, the banner going with it;
// from the bar, on the answer last shown, where the reader is.

const title = ref<HTMLElement | null>(null)
const newsId = useId()
const newsKeysId = useId()
let lastShown: HTMLElement | null = null

// From the keyboard the next step is out of reach: the focus is on the
// answer just shown, the bar past the rest of the document. Alt+N (⌥N on a
// Mac) takes it from anywhere on the page while there is news — but not
// from a text field, where the key writes, nor from under a layer over the
// page.
useEventListener(document, 'keydown', (event: KeyboardEvent) => {
	if (!news.count.value || event.defaultPrevented || event.repeat) return
	if (!isNextNew(event)) return
	if (drawer.value && contentsOpen.value) return
	if (inDialog(event.target) || typing(event.target)) return
	event.preventDefault()
	void showNextNew()
})

async function showNextNew() {
	// An answer that shows the student's text, not the agent's, keeps its
	// mark until it shows the agent's again: open for editing, a save on its
	// way — refused, it would keep the student's text in place — or a
	// refused text waiting for «Try again».
	const held = (answer: string) =>
		editor.editing.value === answer ||
		editor.isSaving(answer) ||
		answer in editor.failed.value
	const id = news.next(held)
	if (!id) return
	const at = parseAnswerId(id)
	if (!at) return
	const block = blocks.value.find((b) => b.key === at.block)
	const many = !!block && isMany(block)
	if (many) sectionViews.get(at.block)?.reveal(at.record)
	await nextTick()
	const box = document.getElementById(answerBoxId(id))
	// The answer itself, named by its text: from there Enter changes it.
	const answer = box?.querySelector<HTMLElement>('button') ?? box
	lastShown = reachAnchor(
		answer ??
			(many ? recordAnchor(at.block, at.record) : sectionAnchor(at.block)),
		{ fallback: sectionAnchor(at.block) }
	)
	// Marked seen failed: the last one is new again, and the banner is back
	// with its buttons for another try.
	if (news.count.value === 0 && !(await news.markSeen())) news.unshow(id)
}

async function markNewSeen(fromBar = false) {
	if (!(await news.markSeen())) return
	await nextTick()
	const at = document.activeElement
	if (at && at !== document.body) return
	// The answer is a button; a section reached in its place is not
	// focusable any more once left, and the title takes the focus instead.
	if (fromBar && lastShown?.isConnected) {
		lastShown.focus({ preventScroll: true })
		if (document.activeElement === lastShown) return
	}
	title.value?.focus({ preventScroll: true })
}

// Leaving saves the open answer, and asks before a text would be lost.
useLeavePrompt(editor, api)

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
	font-size: clamp(1.5rem, 1.3rem + 0.6vw, 1.875rem);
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

/* The «·» between the course, the date and the readers is drawn before each
   item, in the gap the item opens with. The line is pulled back by that gap
   and its box clips what falls out: the separator of an item that opens a
   line is out of view, so none hangs at a line's start. The clip leaves the
   width of a focus ring all round. */
.doc-page-meta {
	margin: calc(1rem - 4px) -4px -4px;
	padding: 4px;
	overflow: hidden;
}

.doc-page-meta-line {
	display: flex;
	flex-wrap: wrap;
	row-gap: 0.25rem;
	align-items: center;
	margin-inline-start: -1.25rem;
}

.doc-page-meta-item {
	position: relative;
	min-width: 0;
	overflow-wrap: anywhere;
	padding-inline-start: 1.25rem;
}

.doc-page-meta-item::before {
	position: absolute;
	inset-inline-start: 0.5rem;
	content: '·';
	content: '·' / '';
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

<style>
/* frappe-ui's breadcrumbs let only the last crumb shrink: in a short header
   the first ran under the buttons and the document's title went. Each crumb
   ends in «…» instead. Here and not in PageHeader, shared by other pages. */
.doc-page-header > div:first-child :is(a, button),
.doc-page-header > div:first-child :is(a, button) > span {
	min-width: 0;
}

.doc-page-header > div:first-child :is(a, button) > span {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
</style>
