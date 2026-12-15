import {
	afterAll,
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import {
	createMemoryHistory,
	createRouter,
	RouterView,
	type Router,
	type RouterHistory,
} from 'vue-router'

// learning-services#949: the course document as its recipient sees it — the
// server's sheet in a sandboxed frame, under a bar that downloads it as PDF
// or in another format (design §4). The page runs on the real
// `useContractResource`; only the server under it is faked.

const { spaces } = vi.hoisted(() => ({
	spaces: { load: vi.fn(), paramFor: vi.fn() },
}))

vi.mock('@/stores/space', () => ({
	PERSONAL: 'personal',
	useSpace: () => spaces,
}))

vi.mock('frappe-ui', async () => {
	const { fakeResource } = await import('./helpers/fakeResource')
	const { defineComponent, h } = await vi.importActual<typeof import('vue')>(
		'vue'
	)
	const { RouterLink } = await vi.importActual<typeof import('vue-router')>(
		'vue-router'
	)
	return {
		createResource: fakeResource,
		usePageMeta: () => {},
		LoadingIndicator: defineComponent({
			render: () => h('span', { 'data-testid': 'loading' }, 'loading'),
		}),
		// frappe-ui's Button: a router link with a `route`, a button else.
		// Loading, it is disabled and says its `loadingText`.
		Button: defineComponent({
			props: {
				route: Object,
				variant: String,
				loading: Boolean,
				loadingText: String,
			},
			emits: ['click'],
			setup:
				(props, { slots, emit }) =>
				() => {
					const children = () =>
						props.loading && props.loadingText
							? [props.loadingText]
							: [slots.prefix?.(), slots.default?.(), slots.suffix?.()]
					return props.route
						? h(RouterLink, { to: props.route }, children)
						: h(
								'button',
								{
									type: 'button',
									disabled: props.loading,
									onClick: () => emit('click'),
								},
								children()
						  )
				},
		}),
		// The trigger, and each option as a menu item with its description.
		Dropdown: defineComponent({
			props: { options: Array, align: String },
			setup:
				(props, { slots }) =>
				() =>
					h('div', { 'data-testid': 'formats', 'data-align': props.align }, [
						slots.default?.(),
						...(
							props.options as {
								label: string
								description: string
								icon: string
								onClick: () => void
							}[]
						).map((option) =>
							h(
								'button',
								{
									type: 'button',
									role: 'menuitem',
									'data-icon': option.icon,
									onClick: option.onClick,
								},
								[h('span', option.label), h('small', option.description)]
							)
						),
					]),
		}),
	}
})

import { hold, server } from './helpers/fakeResource'
import DocumentPreview from '@/pages/Documents/DocumentPreview.vue'
import { routes } from '@/routes'

const require = createRequire(import.meta.url)
const PREVIEW = 'lms_frappe_app.www.artifacts.preview'
const SHEET =
	'<!doctype html><html><body><article class="sheet">Лист</article></body></html>'

// jsdom does not navigate: the download's address is read off `location`.
const location = { href: '' }
const jsdomLocation = window.location
Object.defineProperty(window, 'location', { value: location, writable: true })

const Blank = defineComponent({ render: () => h('div', 'elsewhere') })

let router: Router
const mounted: VueWrapper[] = []

/**
 * A memory history that keeps the entry before in its state, as the web
 * history does (`back`): the page reads it to know where it came from.
 */
function historyWithBack(): RouterHistory {
	const history = createMemoryHistory()
	const push = history.push.bind(history)
	history.push = (to, state) =>
		push(to, { ...(state as object), back: history.location })
	return history
}

async function openPreview(
	path = '/documents/c1/handoff_doc/preview',
	from?: string
) {
	router = createRouter({
		history: historyWithBack(),
		routes: [
			{ path: '/documents', name: 'Documents', component: Blank },
			{
				path: '/documents/:courseName/:artifact/preview',
				name: 'DocumentPreview',
				component: DocumentPreview,
				props: true,
			},
			{
				path: '/documents/:courseName/:artifact/:view?',
				name: 'Document',
				component: Blank,
			},
		],
	})
	if (from) await router.push(from)
	await router.push(path)
	await router.isReady()
	const view = mount(RouterView, {
		attachTo: document.body,
		global: { plugins: [router], mocks: { __: globalThis.__ } },
	})
	mounted.push(view)
	await flushPromises()
	return view
}

const sheet = () =>
	document.querySelector<HTMLIFrameElement>('[data-testid="preview-sheet"]')
const byText = (selector: string, text: string) =>
	Array.from(document.querySelectorAll<HTMLElement>(selector)).find(
		(el) => el.textContent!.trim() === text
	)

beforeEach(() => {
	server.clear()
	server.answers[PREVIEW] = { ok: true, data: { html: SHEET } }
	spaces.load.mockReset().mockResolvedValue(undefined)
	spaces.paramFor.mockReset().mockReturnValue('org1')
	location.href = ''
})

afterEach(() => {
	for (const view of mounted.splice(0)) view.unmount()
	document.body.innerHTML = ''
})

describe('the document preview', () => {
	it('asks for the sheet in the space the document page would choose', async () => {
		await openPreview()
		expect(spaces.load).toHaveBeenCalled()
		expect(spaces.paramFor).toHaveBeenCalledWith('c1')
		expect(server.fetched).toEqual([
			{
				url: PREVIEW,
				params: { course: 'c1', artifact: 'handoff_doc', space: 'org1' },
			},
		])
	})

	// learning-services#961: the document page opened at a space its address
	// names (a link the agent sent back) passes it on: the sheet and its files
	// are the copy the student was reading, and the way back opens that copy.
	it('takes the space the address names', async () => {
		spaces.paramFor.mockReturnValue('personal')
		await openPreview('/documents/c1/handoff_doc/preview?space=acme')
		expect(server.fetched[0].params).toEqual({
			course: 'c1',
			artifact: 'handoff_doc',
			space: 'acme',
		})
		document.querySelector<HTMLElement>('[data-testid="download-pdf"]')!.click()
		expect(location.href).toContain('&space=acme')
		document.querySelector<HTMLElement>('[data-testid="preview-back"]')!.click()
		await flushPromises()
		expect(router.currentRoute.value.name).toBe('Document')
		expect(router.currentRoute.value.query).toEqual({ space: 'acme' })
	})

	it('shows the server’s sheet as it is, in a frame that runs no script', async () => {
		await openPreview()
		const frame = sheet()!
		expect(frame.getAttribute('srcdoc')).toBe(SHEET)
		const sandbox = frame.getAttribute('sandbox')
		expect(sandbox).not.toBeNull()
		expect(sandbox).not.toContain('allow-scripts')
		expect(sandbox).toBe('allow-same-origin')
		expect(frame.getAttribute('title')).toBe('Document preview')
		expect(document.body.textContent).toContain(
			'This is how the recipient will see the document'
		)
	})

	it('waits for the sheet with a loader and no downloads', async () => {
		const gate = hold(PREVIEW)
		await openPreview()
		expect(document.querySelector('[data-testid="loading"]')).not.toBeNull()
		expect(sheet()).toBeNull()
		expect(document.querySelector('[data-testid="download-pdf"]')).toBeNull()
		gate.release()
		await flushPromises()
		expect(document.querySelector('[data-testid="loading"]')).toBeNull()
		expect(sheet()).not.toBeNull()
	})

	it('makes the frame as tall as the sheet', async () => {
		await openPreview()
		const frame = sheet()!
		Object.defineProperty(frame, 'contentDocument', {
			configurable: true,
			value: {
				URL: 'about:srcdoc',
				documentElement: {
					style: {},
					getBoundingClientRect: () => ({ height: 1234.4 }),
				},
			},
		})
		frame.dispatchEvent(new Event('load'))
		await flushPromises()
		expect(frame.style.height).toBe('1235px')
	})

	// Seen on the stand: narrowed, the sheet grew its own scrollbar, was
	// measured in the width the bar left — taller than it is — and nothing
	// measured it again once the bar went. jsdom lays nothing out: the sheet
	// here is taller while it may scroll, as the browser's was.
	it('measures the sheet with no scrollbar of its own', async () => {
		await openPreview()
		const frame = sheet()!
		const root = {
			style: {} as Record<string, string>,
			getBoundingClientRect: () => ({
				height: root.style.overflow === 'hidden' ? 4396 : 4440,
			}),
		}
		Object.defineProperty(frame, 'contentDocument', {
			configurable: true,
			value: { URL: 'about:srcdoc', documentElement: root },
		})
		frame.dispatchEvent(new Event('load'))
		await flushPromises()
		expect(root.style.overflow).toBe('hidden')
		expect(frame.style.height).toBe('4396px')
	})

	// The frame's first resize comes before the sheet: it holds the empty
	// document it starts with, some 16px tall.
	it('measures the sheet only once it has loaded', async () => {
		const jsdomOwn = globalThis.ResizeObserver
		const observers: ResizeObserverCallback[] = []
		globalThis.ResizeObserver = class {
			constructor(report: ResizeObserverCallback) {
				observers.push(report)
			}
			observe() {}
			unobserve() {}
			disconnect() {}
		} as unknown as typeof ResizeObserver
		try {
			await openPreview()
			const frame = sheet()!
			let height = 16
			Object.defineProperty(frame, 'contentDocument', {
				configurable: true,
				value: {
					URL: 'about:srcdoc',
					documentElement: {
						style: {},
						getBoundingClientRect: () => ({ height }),
					},
				},
			})
			const resize = (width: number) =>
				observers.forEach((report) =>
					report(
						[
							{
								target: frame,
								contentRect: { width },
							} as unknown as ResizeObserverEntry,
						],
						{} as ResizeObserver
					)
				)
			resize(800)
			await flushPromises()
			expect(frame.style.height).toBe('100vh')
			height = 3000
			frame.dispatchEvent(new Event('load'))
			await flushPromises()
			expect(frame.style.height).toBe('3000px')
			height = 3600
			resize(500)
			await flushPromises()
			expect(frame.style.height).toBe('3600px')
		} finally {
			if (jsdomOwn) globalThis.ResizeObserver = jsdomOwn
			else Reflect.deleteProperty(globalThis, 'ResizeObserver')
		}
	})

	// A name the icon set lacks is drawn as an empty circle.
	it('names each other format by an icon the set has', async () => {
		await openPreview()
		const icons = Array.from(
			document.querySelectorAll('[data-testid="formats"] [role="menuitem"]')
		).map((item) => item.getAttribute('data-icon')!)
		expect(icons).toEqual(['lucide-file-spreadsheet', 'lucide-file-text'])
		const lucide = dirname(require.resolve('lucide-static/package.json'))
		for (const icon of icons)
			expect(
				existsSync(join(lucide, 'icons', `${icon.slice('lucide-'.length)}.svg`))
			).toBe(true)
	})

	// Aligned to the button's right edge, the menu ran left over the sidebar.
	it('opens the other formats from the button’s left edge', async () => {
		await openPreview()
		expect(
			document
				.querySelector('[data-testid="formats"]')!
				.getAttribute('data-align')
		).toBe('start')
	})

	it('downloads the PDF in the space of the sheet', async () => {
		await openPreview()
		document.querySelector<HTMLElement>('[data-testid="download-pdf"]')!.click()
		expect(location.href).toBe(
			'/api/method/lms_frappe_app.www.artifacts.download?course=c1&artifact=handoff_doc&format=pdf&space=org1'
		)
	})

	// The PDF takes seconds to print; a second press would only meet the
	// server's limit on PDFs a minute.
	it('says the PDF is on its way and takes no second press for a while', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		try {
			await openPreview()
			const button = () =>
				document.querySelector<HTMLButtonElement>(
					'[data-testid="download-pdf"]'
				)!
			button().click()
			await flushPromises()
			expect(button().textContent!.trim()).toBe('Preparing PDF…')
			expect(button().disabled).toBe(true)
			location.href = ''
			button().click()
			expect(location.href).toBe('')
			await vi.advanceTimersByTimeAsync(3000)
			expect(button().disabled).toBe(false)
			expect(button().textContent!.trim()).toBe('Download PDF')
			button().click()
			expect(location.href).toContain('&format=pdf')
		} finally {
			vi.useRealTimers()
		}
	})

	it('offers the other formats, each saying what it is for', async () => {
		await openPreview()
		expect(
			byText('[data-testid="formats"] button', 'Other formats')
		).toBeTruthy()
		const items = Array.from(
			document.querySelectorAll<HTMLElement>(
				'[data-testid="formats"] [role="menuitem"]'
			)
		)
		expect(
			items.map((item) => item.querySelector('span')!.textContent)
		).toEqual(['Excel workbook (.xlsx)', 'Markdown (.md)'])
		expect(
			items.every((item) => item.querySelector('small')!.textContent)
		).toBe(true)
		items[0].click()
		expect(location.href).toContain('&format=xlsx&space=org1')
		items[1].click()
		expect(location.href).toContain('&format=md&space=org1')
	})

	// Come from the document's header: a step back, to the section the
	// student left, and Back does not bring the preview again.
	it('steps back to the document it came from', async () => {
		await openPreview(
			'/documents/c1/handoff_doc/preview',
			'/documents/c1/handoff_doc/deal'
		)
		const back = vi.spyOn(router, 'back')
		const push = vi.spyOn(router, 'push')
		document.querySelector<HTMLElement>('[data-testid="preview-back"]')!.click()
		await flushPromises()
		expect(back).toHaveBeenCalledTimes(1)
		expect(push).not.toHaveBeenCalled()
		expect(router.currentRoute.value.fullPath).toBe(
			'/documents/c1/handoff_doc/deal'
		)
	})

	it('opens the document when it came from elsewhere', async () => {
		await openPreview('/documents/c1/handoff_doc/preview', '/documents')
		const back = vi.spyOn(router, 'back')
		document.querySelector<HTMLElement>('[data-testid="preview-back"]')!.click()
		await flushPromises()
		expect(back).not.toHaveBeenCalled()
		expect(router.currentRoute.value.name).toBe('Document')
		expect(router.currentRoute.value.params).toMatchObject({
			courseName: 'c1',
			artifact: 'handoff_doc',
		})
	})

	it('opens the document, not another one it came from', async () => {
		await openPreview(
			'/documents/c1/handoff_doc/preview',
			'/documents/c1/other_doc'
		)
		const back = vi.spyOn(router, 'back')
		document.querySelector<HTMLElement>('[data-testid="preview-back"]')!.click()
		await flushPromises()
		expect(back).not.toHaveBeenCalled()
		expect(router.currentRoute.value.fullPath).toBe('/documents/c1/handoff_doc')
	})

	it('says why when the server refuses, with the way back', async () => {
		server.answers[PREVIEW] = {
			ok: false,
			error: { code: 'no_document', message: 'Документа нет' },
		}
		await openPreview()
		const error = document.querySelector('[data-testid="preview-error"]')!
		expect(error.textContent).toContain('Документа нет')
		expect(error.querySelector('button')!.textContent!.trim()).toBe(
			'Back to the document'
		)
		expect(sheet()).toBeNull()
		expect(document.querySelector('[data-testid="download-pdf"]')).toBeNull()
		expect(document.querySelector('[data-testid="formats"]')).toBeNull()
	})

	it('says it in its own words when the request fails', async () => {
		server.failures[PREVIEW] = { error: new Error('502') }
		await openPreview()
		expect(
			document.querySelector('[data-testid="preview-error"]')!.textContent
		).toContain('Could not show the document')
	})
})

describe('the preview’s address', () => {
	const resolve = (path: string) =>
		createRouter({ history: createMemoryHistory(), routes }).resolve(path)

	it('is not taken for a section of the document', () => {
		const to = resolve('/documents/c1/handoff_doc/preview')
		expect(to.name).toBe('DocumentPreview')
		expect(to.params).toEqual({ courseName: 'c1', artifact: 'handoff_doc' })
	})

	it('leaves the document’s own sections to the document', () => {
		expect(resolve('/documents/c1/handoff_doc/deal').name).toBe('Document')
		expect(resolve('/documents/c1/handoff_doc').name).toBe('Document')
	})
})

// Put jsdom's back for whatever runs after in the same worker.
afterAll(() => {
	Object.defineProperty(window, 'location', {
		value: jsdomLocation,
		writable: true,
	})
})
