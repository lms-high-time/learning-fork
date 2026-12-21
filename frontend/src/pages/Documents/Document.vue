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
					<!-- The sheet's own words beside the answers: each section's
						description and what the document is for (learning-services#975).
						On by itself at a document opened empty; else as the student
						last chose. The sign alone in a short header. -->
					<button
						type="button"
						data-testid="hints-button"
						class="doc-page-control text-ink-gray-7 hover:bg-surface-gray-2 hover:text-ink-gray-9"
						:class="{ 'doc-page-hints-on': hints.on.value }"
						:aria-pressed="hints.on.value"
						:aria-label="compact ? __('Hints') : undefined"
						:title="__('Show what each section is for')"
						@click="hints.toggle()"
					>
						<span class="lucide-lightbulb size-4 shrink-0" aria-hidden="true" />
						<span v-if="!compact">{{ __('Hints') }}</span>
					</button>
					<!-- The files, each format saying what goes into it, and the
						sheet as its recipient sees it: one quiet menu, not a PDF
						pushed first (learning-services#975). To the button's right
						edge: it is the header's last. -->
					<Dropdown :options="downloads" align="end">
						<Button
							variant="outline"
							data-testid="download-button"
							:aria-label="__('Download')"
						>
							<template #prefix>
								<span class="lucide-download size-4" aria-hidden="true" />
							</template>
							<template v-if="!compact">{{ __('Download') }}</template>
						</Button>
					</Dropdown>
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
					:lessons="outlineLessons"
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
						v-if="doc.purpose && (openedEmpty || hints.on.value)"
						class="mt-2.5 max-w-[68ch] whitespace-pre-line text-p-base text-ink-gray-7"
					>
						{{ doc.purpose }}
					</p>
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
					§1): the records it is in, each a link there that takes its
					answers' marks off (learning-services#961); «Mark as seen»
					takes them all. -->
				<!-- The list after the line it explains; «Mark as seen» last on a
					phone, beside the line from a tablet up. -->
				<section
					v-if="news.count.value"
					class="doc-page-news mt-6 rounded-lg bg-surface-blue-1 px-4 py-3.5"
					:aria-labelledby="newsId"
					data-testid="agent-news"
				>
					<p
						:id="newsId"
						class="doc-page-news-title text-p-base text-ink-blue-9"
					>
						{{ plural(news.count.value, AGENT_NEWS) }}
					</p>
					<ul ref="newsList" class="doc-page-news-list flex flex-col">
						<li
							v-for="item in newsShown"
							:key="item.key"
							class="doc-page-news-line text-p-base"
						>
							<a
								:href="safeUrl(`#${item.anchor}`)"
								class="doc-page-news-link text-ink-blue-9"
								@click="(event) => openNews(event, item)"
								>{{ item.title }}</a
							><span class="sr-only">, </span>
							<span class="text-ink-gray-7">{{ item.labels.join(', ') }}</span>
						</li>
					</ul>
					<button
						v-if="newsLeftOut"
						type="button"
						class="doc-page-news-more text-ink-blue-8 hover:text-ink-blue-9"
						aria-expanded="false"
						@click="showAllNews"
					>
						{{ plural(newsLeftOut, NEWS_MORE) }}
					</button>
					<button
						type="button"
						class="doc-page-control doc-page-news-seen border border-outline-blue-2 bg-surface-base text-ink-blue-9 hover:bg-surface-blue-2"
						:aria-disabled="news.marking.value || undefined"
						@click="markNewSeen"
					>
						{{ __('Mark as seen') }}
					</button>
				</section>

				<DocLead v-if="lead.length" class="mt-6" :lines="lead" @go="openLead" />

				<DocSection
					v-for="(block, i) in doc.blocks"
					:key="block.key"
					:ref="(section) => keepSection(block.key, section)"
					:block="block"
					:number="i + 1"
					:place="place"
					:lesson="lessonOf(block)"
					:next="block.key === nextSection"
					:hints="hints.on.value"
					:editor="editor"
					:api="api"
					:marked="news.marked.value"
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
import { useResizeObserver } from '@vueuse/core'
import { useRoute, useRouter } from 'vue-router'
import { reachAnchor } from '@/utils/reachAnchor'
import { safeUrl } from '@/utils/safeUrl'
import {
	Button,
	createResource,
	Dropdown,
	LoadingIndicator,
	toast,
	usePageMeta,
} from 'frappe-ui'
import PageHeader from '@/components/Layouts/PageHeader.vue'
import DocLead from '@/components/Documents/DocLead.vue'
import DocOutline, {
	DOC_OUTLINE_PANEL_ID,
} from '@/components/Documents/DocOutline.vue'
import DocSection, {
	type SectionRemoved,
} from '@/components/Documents/DocSection.vue'
import DocUndoToast, {
	type UndoOffer,
} from '@/components/Documents/DocUndoToast.vue'
import { useDocument } from '@/composables/useDocument'
import { useAgentNews, type NewsRecord } from '@/composables/useAgentNews'
import {
	answerBoxId,
	answerId,
	useAnswerEditor,
} from '@/composables/useAnswerEditor'
import { useContentsDrawer } from '@/composables/useDocumentContents'
import { useDocumentHints } from '@/composables/useDocumentHints'
import { leavePrompt, useLeavePrompt } from '@/composables/useLeavePrompt'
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
	documentDownloadUrl,
	type DownloadFormat,
	leadLines,
	type LeadPlace,
	nextEmptySection,
	sectionState,
	NEWS_MORE,
	recordAnchor,
	recordsOf,
	sectionAnchor,
} from '@/utils/documentView'

// The course document read whole (learning-services#920, design §1–§3): its
// head, then every section in order, each answer edited in place on click.
// The head says what the student found out — the course's «In short» — and
// not how much of the template is filled: an unanswered question is said
// where it is answered, in its record (learning-services#963). The page's
// header says how the last save went and leads to the document's preview,
// where it is downloaded (learning-services#949). The address may name a
// section (`view`, `#section-…`, `#block-…`) or a record (`#record-…`): the
// page opens there.

/**
 * Narrower than this, the header says it short (px of the page's width).
 * Was 880 with the «Show unfilled» switch, some 250px in Russian, and kept a
 * little of its room for the breadcrumbs: at 720px, with the contents'
 * button and the longest status in full, they still have some 300px.
 */
const COMPACT_BELOW = 720

const props = defineProps<{
	courseName: string
	artifact: string
	view?: string
}>()

const session = sessionStore()
const drawer = useContentsDrawer()
const route = useRoute()
const router = useRouter()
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
	[() => props.courseName, namedSpace],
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
const nextSection = computed(() => nextEmptySection(blocks.value))

// What the document is for is said to the one about to start it. Above a
// started one it took a phone's first screen from what the document found
// out (learning-services#963). Settled as the document opens: gone with the
// first answer saved, it would move the page under the one writing.
const openedEmpty = ref(false)
watch(
	() => !!doc.value,
	() => {
		openedEmpty.value = blocks.value.every(
			(block) => sectionState(block) === 'empty'
		)
	},
	{ immediate: true }
)

// «Hints» (learning-services#975): the sheet reads clean — the answers and
// the next question — and the hints add what each section is for. A student
// who never chose has them at a document opened empty.
const hints = useDocumentHints(openedEmpty)

// The lesson each section is filled in, for the contents: on the sheet a
// section not started names it, a started one does not.
const outlineLessons = computed(() =>
	Object.fromEntries(
		blocks.value.flatMap((block) => {
			const lesson = lessons.value.find((l) => l.id === block.lesson)
			return lesson
				? [[block.key, { number: lesson.number, title: lesson.title }]]
				: []
		})
	)
)
const changed = computed(() => changedAt(doc.value?.modified)?.full ?? '')

const contentsOpen = ref(false)
const contentsButton = ref<HTMLButtonElement | null>(null)

// The header's word on the last save (design §3.2), a dot for it on a phone.
const { status } = useSaveStatus(api, editor)
const STATUS_DOT: Record<SaveTone, string> = {
	busy: 'bg-surface-gray-5',
	saved: 'bg-surface-teal-7',
	failed: 'bg-surface-red-7',
}

// ---------------------------------------------------------------- the files
//
// «Download» (learning-services#975): the three formats, each saying what
// goes into it — the PDF is the one to send, without the sections the
// student keeps for themselves (learning-services#969) — and the preview.
// The file holds what the student sees: the open answer is saved first and
// the writes on their way are waited for — opening the menu takes the focus
// out of a field, which starts its save. A text the server still lacks (a
// refused write, a choice to make with the agent) holds the file back. The
// file comes by a link with `download`: a navigation would ask, through the
// leave prompt, whether to leave a page the student is not leaving.

/** How long the PDF takes no second press: the server prints it in seconds. */
const PDF_PAUSE_MS = 3000
let pdfAt = 0

const saves = leavePrompt(editor, api)

async function download(format: DownloadFormat) {
	// Held from the press: a second one while the saves settle is the same.
	if (format === 'pdf') {
		if (Date.now() - pdfAt < PDF_PAUSE_MS) return
		pdfAt = Date.now()
	}
	if (!(await saves.allSaved())) {
		if (format === 'pdf') pdfAt = 0
		toast.error(
			__('An edit is not saved: the file would leave it out. Save it first.')
		)
		return
	}
	const link = document.createElement('a')
	link.href = documentDownloadUrl(
		props.courseName,
		props.artifact,
		format,
		api.space.value ?? namedSpace.value
	)
	link.download = ''
	link.hidden = true
	document.body.append(link)
	link.click()
	link.remove()
	if (format === 'pdf') toast.success(__('Preparing PDF…'))
}

const hasPrivate = computed(() => blocks.value.some((block) => block.private))
const downloads = computed(() => [
	{
		label: __('PDF'),
		description: hasPrivate.value
			? __('To send: without the sections for yourself')
			: __('To send or print'),
		icon: 'lucide-file-text',
		onClick: () => void download('pdf'),
	},
	{
		label: __('Excel workbook (.xlsx)'),
		description: __('The whole document, as tables'),
		icon: 'lucide-file-spreadsheet',
		onClick: () => void download('xlsx'),
	},
	{
		label: __('Markdown (.md)'),
		description: __('The whole document, as text'),
		icon: 'lucide-file-code',
		onClick: () => void download('md'),
	},
	{
		label: __('Preview'),
		description: __('The sheet as its recipient will see it'),
		icon: 'lucide-eye',
		onClick: () => void router.push(previewRoute.value),
	},
])

// No space in the address, unless this page's names one: the preview
// chooses it as this page does, so a kept address cannot hold one the
// student has since switched away from — and a space the address named
// (a link from the agent) goes on with it, the preview showing this copy.
const previewRoute = computed(() => ({
	name: 'DocumentPreview',
	params: { courseName: props.courseName, artifact: props.artifact },
	...(namedSpace.value ? { query: { space: namedSpace.value } } : {}),
}))
// The header says it short — the status as a dot, «Hints» and «Download»
// as their signs —
// when the page is narrow, not the window: beside the sidebar a tablet
// leaves the page some 540px, and the long words pushed the breadcrumbs
// under the buttons. Measured before the first paint; unmeasured, as with no
// ResizeObserver, it says it all.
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
// The banner lists the records the agent changed (learning-services#961). A
// line takes the reader to its record as the contents do — a collapsed card
// opens, the focus goes with them — and its answers lose their marks: the
// line leaves the list. Once the last one is opened the document is marked
// seen: the student has been shown all of it. A long list shows its first
// lines, the rest on demand. «Mark as seen» leaves the focus on the title,
// the banner going with it.

/** Lines the list shows at first; one more is shown rather than «1 more». */
const NEWS_SHOWN = 5

const title = ref<HTMLElement | null>(null)
const newsId = useId()
const newsList = ref<HTMLElement | null>(null)
const newsOpen = ref(false)
watch(
	() => api.showsOpened.value,
	(opened) => {
		if (!opened) newsOpen.value = false
	},
	{ flush: 'sync' }
)
const newsCut = computed(
	() => !newsOpen.value && news.records.value.length > NEWS_SHOWN + 1
)
const newsShown = computed(() =>
	newsCut.value ? news.records.value.slice(0, NEWS_SHOWN) : news.records.value
)
const newsLeftOut = computed(() =>
	newsCut.value ? news.records.value.length - NEWS_SHOWN : 0
)

/** The rest of the list, the focus on the first line that came into view. */
async function showAllNews() {
	newsOpen.value = true
	await nextTick()
	newsList.value
		?.querySelectorAll<HTMLElement>('a')
		[NEWS_SHOWN]?.focus({ preventScroll: true })
}

/**
 * A plain click goes to the record in the page; one with a modifier or
 * another button is the browser's — a new tab, a new window — and takes no
 * mark off.
 */
async function openNews(event: MouseEvent, item: NewsRecord) {
	if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
	if (event.button !== 0) return
	event.preventDefault()
	// An answer that shows the student's text, not the agent's, keeps its
	// mark until it shows the agent's again: open for editing, a save on its
	// way — refused, it would keep the student's text in place — or a
	// refused text waiting for «Try again».
	const held = (answer: string) =>
		editor.editing.value === answer ||
		editor.isSaving(answer) ||
		answer in editor.failed.value
	const shownIds = news.show(item.ids, held)
	if (item.many) sectionViews.get(item.block)?.reveal(item.record)
	await nextTick()
	reachAnchor(item.anchor, { fallback: sectionAnchor(item.block) })
	// Marked seen failed: the last record is new again, and the banner is
	// back with it for another try.
	if (shownIds.length && news.count.value === 0 && !(await news.markSeen()))
		news.unshow(shownIds)
}

async function markNewSeen() {
	if (!(await news.markSeen())) return
	await nextTick()
	const at = document.activeElement
	if (at && at !== document.body) return
	title.value?.focus({ preventScroll: true })
}

// ---------------------------------------------------------------- in short
//
// What the document found out, before its sections (learning-services#963). A
// line takes the reader to its answer as the news does. One not decided yet
// opens there for writing — in a section the student has started; one not
// started is filled by its lesson, and the line leads to its heading, which
// says so.

const lead = computed(() => leadLines(doc.value))

async function openLead(place: LeadPlace, decided: boolean) {
	if (place.many) sectionViews.get(place.block)?.reveal(place.record)
	const answer = answerId(place.block, place.record, place.column)
	// The conflict first: the answer in it may be this very one, open already.
	// Not opened with nothing to choose: the answer's own write is on its way,
	// and the reader is taken to it.
	if (!decided && place.started)
		if (editor.toConflict() || editor.open(answer)) return
	await nextTick()
	reachAnchor(place.started ? answerBoxId(answer) : place.anchor, {
		fallback: place.anchor,
	})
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

/* «Hints» on: pressed, as a toggle is — a fill and the accent, so it is
   told by more than colour. */
.doc-page-hints-on {
	background-color: var(--surface-gray-2);
	color: var(--ink-blue-8);
}

/* «Mark as seen» after the list on a phone, where the line takes the width;
   beside the line from 640px, as the header's controls are. */
.doc-page-news {
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	grid-template-areas: 'title' 'list' 'more' 'seen';
	align-items: center;
}

.doc-page-news-title {
	grid-area: title;
}

.doc-page-news-list {
	grid-area: list;
	margin-top: 0.5rem;
}

.doc-page-news-more {
	grid-area: more;
	justify-self: start;
}

.doc-page-news-seen {
	grid-area: seen;
	justify-self: start;
	margin-top: 0.625rem;
}

@media (min-width: 640px) {
	.doc-page-news {
		grid-template-columns: minmax(0, 1fr) auto;
		grid-template-areas: 'title seen' 'list list' 'more more';
		column-gap: 1rem;
	}

	.doc-page-news-seen {
		margin-top: 0;
	}
}

.doc-page-news-line {
	display: flex;
	flex-wrap: wrap;
	column-gap: 0.5rem;
	align-items: baseline;
}

.doc-page-news-link,
.doc-page-news-more {
	display: inline-flex;
	align-items: center;
	min-height: 2rem;
	border-radius: 0.25rem;
	text-align: start;
	text-decoration: underline;
	text-underline-offset: 3px;
}

.doc-page-news-link {
	font-weight: 500;
	text-decoration-color: color-mix(in srgb, currentColor 40%, transparent);
}

.doc-page-news-more {
	font-size: 0.875rem;
	font-weight: 500;
}

.doc-page-control:focus-visible,
.doc-page-news-link:focus-visible,
.doc-page-news-more:focus-visible,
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
