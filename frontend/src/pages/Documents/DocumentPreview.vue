<template>
	<div data-testid="document-preview" class="min-h-full bg-surface-gray-2">
		<!-- Dark, so the page reads as a look at the document from outside,
			not as the document itself, where the student writes. -->
		<header class="preview-bar sticky top-0 z-10 bg-surface-gray-10">
			<div
				class="mx-auto flex max-w-[69rem] flex-wrap items-center gap-x-3.5 gap-y-2.5 px-4 py-2.5 sm:px-5"
			>
				<Button
					variant="ghost"
					class="preview-bar-quiet"
					data-testid="preview-back"
					@click="backToDocument"
				>
					<template #prefix>
						<span class="lucide-arrow-left size-4" aria-hidden="true" />
					</template>
					{{ __('Back to the document') }}
				</Button>
				<p class="preview-bar-note min-w-0 flex-[1_1_12.5rem] text-p-sm">
					{{ __('This is how the recipient will see the document') }}
				</p>
				<template v-if="state === 'ready'">
					<!-- From the button's left edge: aligned to its right, the menu
						ran left over the sidebar on a tablet. Near the screen's
						edge reka moves it back inside. -->
					<Dropdown :options="formats" align="start">
						<Button variant="outline" class="preview-bar-quiet">
							{{ __('Other formats') }}
							<template #suffix>
								<span class="lucide-chevron-down size-4" aria-hidden="true" />
							</template>
						</Button>
					</Dropdown>
					<!-- The PDF takes seconds to print: the button says so and takes
						no second press meanwhile, which would only run into the
						server's limit on PDFs a minute. -->
					<Button
						variant="outline"
						data-testid="download-pdf"
						:loading="preparing"
						:loading-text="__('Preparing PDF…')"
						@click="downloadPdf"
					>
						<template #prefix>
							<span class="lucide-download size-4" aria-hidden="true" />
						</template>
						{{ __('Download PDF') }}
					</Button>
				</template>
			</div>
		</header>

		<div
			v-if="state === 'loading'"
			class="flex items-center justify-center p-10"
		>
			<LoadingIndicator class="size-5 text-ink-gray-5" />
		</div>

		<div
			v-else-if="state === 'error'"
			role="alert"
			data-testid="preview-error"
			class="mx-auto max-w-[69rem] p-5 text-p-base text-ink-gray-7"
		>
			{{ failure }}
			<button type="button" class="underline" @click="backToDocument">
				{{ __('Back to the document') }}
			</button>
		</div>

		<!-- The sheet the server made, as it made it: the same page the PDF is
			printed from (design §4), so it is shown, not drawn again here. -->
		<!-- Why: `allow-same-origin` and nothing else. Without it the sheet's
			origin is opaque and the page cannot read how tall it is: the frame
			would be a box of a guessed height scrolling inside the page. With
			it alone the sheet still runs no script — `allow-scripts` is what
			would let it, and only the two together let a frame lift its own
			sandbox — submits no form, opens nothing and cannot move this page.
			The server escapes everything the student wrote into it. -->
		<iframe
			v-else
			ref="frame"
			data-testid="preview-sheet"
			class="block w-full border-0"
			sandbox="allow-same-origin"
			:srcdoc="html"
			:title="__('Document preview')"
			:style="{ height: frameHeight ? `${frameHeight}px` : '100vh' }"
			@load="onLoad"
		/>
	</div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { useRoute, useRouter } from 'vue-router'
import { Button, Dropdown, LoadingIndicator, usePageMeta } from 'frappe-ui'
import { useContractResource } from '@/composables/useContractResource'
import { useSpace } from '@/stores/space'
import { withSpace } from '@/utils/space'
import { documentDownloadUrl, type DownloadFormat } from '@/utils/documentView'

// The course document as its recipient will see it, and its files
// (learning-services#949, design §4): the sheet the PDF is printed from, in a
// frame, under a bar that downloads it. The space is chosen as the document
// page chooses it (`useDocument`): the switcher's, or the one the document's
// address named (a link from the agent, learning-services#961), which the
// document page passes on and «Back to the document» takes back — the sheet,
// its files and the document are one copy.

const props = defineProps<{
	courseName: string
	artifact: string
}>()

const router = useRouter()
const route = useRoute()
const spaces = useSpace()

/** The space the address names, as the document page passed it on. */
const named = computed(() => {
	const space = route.query.space
	return typeof space === 'string' && space ? space : undefined
})

// The space the sheet was asked in: its files are asked in the same one.
const space = ref<string | undefined>()

const sheet = useContractResource<{ html: string }>({
	url: 'lms_frappe_app.www.artifacts.preview',
	makeParams: () =>
		withSpace(
			{ course: props.courseName, artifact: props.artifact },
			space.value
		),
	fallback: () =>
		__('Could not show the document. Check the connection and open it again.'),
})
const { state, failure } = sheet
const html = computed(() => sheet.data.value?.html ?? '')

// ---------------------------------------------------------------- the frame
//
// As tall as the sheet, so the page scrolls and the frame never does. Read
// once the sheet has loaded, and again when the frame's width changes: a
// narrower sheet wraps into more lines. The html element's own height, not
// its `scrollHeight`, which is never less than the frame: once grown, the
// frame would never shrink back.
//
// Why the sheet's own scrollbar is turned off: narrowed, the sheet is
// taller than the frame until the frame is given its new height, so it
// grew a scrollbar and was measured in the width that bar left — taller
// than it is. The new height took the bar away and the sheet reflowed
// wider, but the frame's own width had not changed, so nothing measured it
// again: on the stand the frame stayed 45–230px too tall. With no bar the
// sheet is always laid out at the frame's width. Only how the frame
// scrolls is touched, not the sheet; a wheel over it scrolls the page.

const frame = ref<HTMLIFrameElement | null>(null)
const frameHeight = ref<number | null>(null)
// The frame whose sheet has loaded. Before its `load` the frame holds the
// empty document it starts with, some 16px tall: measured, it would snap
// shut and open again. A new sheet in the same frame keeps the old one on
// screen until it loads, and the old one measures true.
const loadedFrame = ref<HTMLIFrameElement | null>(null)

function onLoad() {
	// The sheet's own document, not the empty one: `about:srcdoc`.
	if (frame.value?.contentDocument?.URL !== 'about:srcdoc') return
	loadedFrame.value = frame.value
	measure()
}

function measure() {
	if (!frame.value || frame.value !== loadedFrame.value) return
	const root = frame.value.contentDocument?.documentElement
	if (!root) return
	root.style.overflow = 'hidden'
	const height = Math.ceil(root.getBoundingClientRect().height)
	if (height > 0) frameHeight.value = height
}

watch(
	[() => props.courseName, () => props.artifact, named],
	() => {
		frameHeight.value = null
		void sheet.load({
			before: async () => {
				await spaces.load()
				space.value = named.value || spaces.paramFor(props.courseName)
			},
		})
	},
	{ immediate: true }
)

// A new sheet is measured afresh as it loads; the frame's width is watched
// for as long as the page is open.
let lastWidth = 0
useResizeObserver(frame, ([entry]) => {
	const width = entry.contentRect.width
	if (width === lastWidth) return
	lastWidth = width
	measure()
})

// ---------------------------------------------------------------- the files
//
// A plain navigation, as the document's downloads always were: the server
// answers with the file, and the page stays where it is.

/** How long «Download PDF» waits before it takes another press (ms). */
const PDF_PAUSE_MS = 3000

const preparing = ref(false)
let pause: ReturnType<typeof setTimeout> | undefined
function downloadPdf() {
	if (preparing.value) return
	preparing.value = true
	pause = setTimeout(() => (preparing.value = false), PDF_PAUSE_MS)
	download('pdf')
}
onBeforeUnmount(() => clearTimeout(pause))

function download(format: DownloadFormat) {
	window.location.href = documentDownloadUrl(
		props.courseName,
		props.artifact,
		format,
		space.value
	)
}

// Each format says what it is for: the PDF is the button, these are for
// those who will go on with the document elsewhere.
const formats = computed(() => [
	{
		label: __('Excel workbook (.xlsx)'),
		description: __('Keep working on it as a spreadsheet'),
		icon: 'lucide-file-spreadsheet',
		onClick: () => download('xlsx'),
	},
	{
		label: __('Markdown (.md)'),
		description: __('Paste into notes or a wiki as plain text'),
		icon: 'lucide-file-text',
		onClick: () => download('md'),
	},
])

// ---------------------------------------------------------------- the way back
//
// Come from the document's header, the way back is a step back: the
// document opens at the address it had — the section a lesson named, a
// link from the contents — and the browser's Back does not bring the
// preview again. Not the scroll: the page scrolls inside the app's own
// container, which the router does not restore. Opened any other way — a
// link, a reload — it opens the document. The entry before this one is the
// router's to know (`history.state.back`, written by the web history).

function cameFromDocument(): boolean {
	const back = (router.options.history.state as { back?: unknown } | null)?.back
	if (typeof back !== 'string') return false
	const from = router.resolve(back)
	return (
		from.name === 'Document' &&
		from.params.courseName === props.courseName &&
		from.params.artifact === props.artifact
	)
}

function backToDocument() {
	if (cameFromDocument()) router.back()
	else
		void router.push({
			name: 'Document',
			params: { courseName: props.courseName, artifact: props.artifact },
			...(named.value ? { query: { space: named.value } } : {}),
		})
}

usePageMeta(() => ({ title: __('Document preview') }))
</script>

<style scoped>
/* The bar is the inverse of the page: its words and quiet controls take the
   page's background for their colour, so the dark theme turns it light. The
   frappe-ui variants are drawn for the page's own surface; on the bar they
   are given its colours, the main action kept as frappe-ui draws it. */
.preview-bar {
	color: var(--ink-base);
}

.preview-bar-note {
	color: color-mix(in srgb, var(--ink-base) 78%, transparent);
}

.preview-bar .preview-bar-quiet {
	color: var(--ink-base);
	background-color: transparent;
	border-color: color-mix(in srgb, var(--ink-base) 30%, transparent);
}

.preview-bar .preview-bar-quiet:hover,
.preview-bar .preview-bar-quiet[data-state='open'] {
	background-color: color-mix(in srgb, var(--ink-base) 12%, transparent);
}

.preview-bar :focus-visible {
	outline: 2px solid var(--ink-base);
	outline-offset: 2px;
}
</style>
