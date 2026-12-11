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
		Button: defineComponent({
			props: { route: Object, variant: String },
			emits: ['click'],
			setup:
				(props, { slots, emit }) =>
				() => {
					const children = () => [
						slots.prefix?.(),
						slots.default?.(),
						slots.suffix?.(),
					]
					return props.route
						? h(RouterLink, { to: props.route }, children)
						: h(
								'button',
								{ type: 'button', onClick: () => emit('click') },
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

async function openPreview(
	path = '/documents/c1/handoff_doc/preview?space=org1'
) {
	router = createRouter({
		history: createMemoryHistory(),
		routes: [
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
	spaces.paramFor.mockReset().mockReturnValue('personal')
	location.href = ''
})

afterEach(() => {
	for (const view of mounted.splice(0)) view.unmount()
	document.body.innerHTML = ''
})

describe('the document preview', () => {
	it('asks for the sheet of the document in the space it was opened in', async () => {
		await openPreview()
		expect(server.fetched).toEqual([
			{
				url: PREVIEW,
				params: { course: 'c1', artifact: 'handoff_doc', space: 'org1' },
			},
		])
		expect(spaces.load).not.toHaveBeenCalled()
	})

	it('asks in the space the document page would choose when the address names none', async () => {
		spaces.paramFor.mockReturnValue('org2')
		await openPreview('/documents/c1/handoff_doc/preview')
		expect(spaces.load).toHaveBeenCalled()
		expect(spaces.paramFor).toHaveBeenCalledWith('c1')
		expect(server.fetched[0].params).toEqual({
			course: 'c1',
			artifact: 'handoff_doc',
			space: 'org2',
		})
	})

	it('keeps the space of the latest address when an earlier ask lands late', async () => {
		let spacesLoaded = () => {}
		spaces.load.mockReturnValue(
			new Promise<void>((resolve) => (spacesLoaded = resolve))
		)
		spaces.paramFor.mockReturnValue('personal')
		await openPreview('/documents/c1/handoff_doc/preview')
		await router.push('/documents/c1/handoff_doc/preview?space=org1')
		await flushPromises()
		spacesLoaded()
		await flushPromises()
		document.querySelector<HTMLElement>('[data-testid="download-pdf"]')!.click()
		expect(location.href).toContain('&space=org1')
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
			value: { documentElement: root },
		})
		frame.dispatchEvent(new Event('load'))
		await flushPromises()
		expect(root.style.overflow).toBe('hidden')
		expect(frame.style.height).toBe('4396px')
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

	it('leads back to the document', async () => {
		await openPreview()
		document.querySelector<HTMLElement>('[data-testid="preview-back"]')!.click()
		await flushPromises()
		expect(router.currentRoute.value.name).toBe('Document')
		expect(router.currentRoute.value.params).toMatchObject({
			courseName: 'c1',
			artifact: 'handoff_doc',
		})
	})

	it('says why when the server refuses, with the way back', async () => {
		server.answers[PREVIEW] = {
			ok: false,
			error: { code: 'no_document', message: 'Документа нет' },
		}
		await openPreview()
		const error = document.querySelector('[data-testid="preview-error"]')!
		expect(error.textContent).toContain('Документа нет')
		expect(error.querySelector('a')!.textContent).toBe('Back to the document')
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
