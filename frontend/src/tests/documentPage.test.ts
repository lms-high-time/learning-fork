import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import {
	createMemoryHistory,
	createRouter,
	RouterView,
	type Router,
} from 'vue-router'
import type { DocBlock, DocumentData } from '@/utils/documentTable'

// learning-services#920: the course document as one page — every section in
// order, each answer edited in place, the gaps on demand, the save status in
// the header (design §1–§3). The page runs on the real `useDocument` and
// `useAnswerEditor`; only the server under them is faked.

const { server, call, toast, screen, session } = vi.hoisted(() => ({
	server: {
		doc: null as unknown as DocumentData,
		version: 1,
		modified: '2026-12-01T10:00:00' as string | null,
		/** The next reads fail. */
		readFails: false,
		reads: 0,
		/** The parameters of the last read. */
		params: null as Record<string, unknown> | null,
		created: 0,
		/** The course map answers once this settles. */
		mapGate: Promise.resolve() as Promise<unknown>,
	},
	call: vi.fn(),
	toast: { success: vi.fn(), error: vi.fn() },
	screen: { width: 1280 },
	session: { isLoggedIn: true },
}))

vi.mock('@/stores/session', () => ({ sessionStore: () => session }))
vi.mock('@/stores/space', () => ({
	PERSONAL: 'personal',
	useSpace: () => ({
		load: () => Promise.resolve(),
		paramFor: () => 'personal',
		hasOrganizations: false,
		spaces: [],
	}),
}))

vi.mock('@/utils/composables', async () => {
	const { computed, reactive } = await import('vue')
	const state = reactive({ width: screen.width })
	Object.defineProperty(screen, 'width', {
		get: () => state.width,
		set: (width: number) => (state.width = width),
	})
	return {
		MOBILE_BREAKPOINT: 640,
		useScreenSize: () => ({
			isMobile: computed(() => screen.width < 640),
			size: {
				get width() {
					return screen.width
				},
			},
		}),
	}
})

const MAP = {
	title: 'Передача работы',
	next_lesson: 'L4',
	chapters: [
		{
			lessons: [
				{ id: 'L3', number: 3, title: 'Передачи' },
				{ id: 'L4', number: 4, title: 'Договориться' },
			],
		},
	],
}

const OTHER_MAP = { title: 'Второй курс', next_lesson: null, chapters: [] }

vi.mock('frappe-ui', async () => {
	const { defineComponent, h, reactive } = await vi.importActual<
		typeof import('vue')
	>('vue')
	const { RouterLink } = await vi.importActual<typeof import('vue-router')>(
		'vue-router'
	)
	const read = () => ({
		ok: true,
		data: {
			...structuredClone(server.doc),
			version: server.version,
			modified: server.modified,
			space: (server.params?.space as string | undefined) ?? 'personal',
		},
	})
	return {
		call: (...args: unknown[]) => call(...args),
		toast,
		usePageMeta: () => {},
		LoadingIndicator: defineComponent({ render: () => h('span', 'loading') }),
		// frappe-ui's Button with a `route` is a router link.
		Button: defineComponent({
			props: { route: Object, variant: String },
			setup:
				(props, { slots }) =>
				() => {
					const children = () => [slots.prefix?.(), slots.default?.()]
					return props.route
						? h(RouterLink, { to: props.route }, children)
						: h('button', { type: 'button' }, children())
				},
		}),
		createResource: (options: {
			url: string
			onError?: (e: unknown) => void
		}) => {
			if (options.url.endsWith('course_map')) {
				const params = (
					options as unknown as {
						makeParams: () => { course: string }
					}
				).makeParams
				const map = reactive({
					data: null as unknown,
					loading: false,
					fetch: async () => {
						const { course } = params()
						map.loading = true
						await server.mapGate
						map.data = { data: course === 'c2' ? OTHER_MAP : MAP }
						map.loading = false
						return map.data
					},
				})
				return map
			}
			const resource = reactive({
				data: null as unknown,
				loading: false,
				reload: async () => {
					server.reads++
					server.params =
						(
							options as unknown as {
								makeParams?: () => Record<string, unknown>
							}
						).makeParams?.() ?? null
					await Promise.resolve()
					if (server.readFails) {
						const error = new Error('down')
						options.onError?.(error)
						throw error
					}
					resource.data = read()
					return resource.data
				},
				setData: (data: unknown) => (resource.data = data),
			})
			return resource
		},
	}
})

import DocumentPage from '@/pages/Documents/Document.vue'
import { answerBoxId, answerId } from '@/composables/useAnswerEditor'
import DocUndoToast from '@/components/Documents/DocUndoToast.vue'

const blocks = (): DocBlock[] => [
	{
		key: 'deal',
		title: 'Договорённость',
		lesson: 'L4',
		rows: 'one',
		columns: [
			{ key: 'owner', title: 'Кто отвечает', required: true },
			{ key: 'with', title: 'С кем договорились', required: true },
			{ key: 'kind', title: 'Вид сбоя', required: false },
			{ key: 'cause', title: 'Причина', required: { if_column: 'kind' } },
		],
		values: { owner: 'Марина' },
	},
	{
		key: 'handoffs',
		title: 'Передачи и сбои',
		lesson: 'L3',
		rows: 'many',
		columns: [
			{ key: 'step', title: 'Передача', required: true },
			{ key: 'fix', title: 'Мера', required: true },
		],
		items: [
			{ id: 'A1', step: 'Замеры менеджеру', fix: '' },
			{ id: 'A2', step: 'Счёт бухгалтерии', fix: 'Шаблон письма' },
		],
	},
	{
		key: 'summary',
		title: 'Итог',
		lesson: null,
		rows: 'one',
		columns: [{ key: 'text', title: 'Текст', required: true }],
		values: { text: 'Готово' },
		filled: true,
	},
	{
		key: 'later',
		title: 'Потом',
		lesson: null,
		rows: 'one',
		columns: [{ key: 'text', title: 'Текст', required: true }],
		values: {},
	},
]

/** `update_artifact` on the fake server: the next read shows the write. */
function apply(args: {
	key: string
	fields?: Record<string, string>
	rows?: Record<string, string>[]
	delete_rows?: string[]
}) {
	const block = server.doc.blocks.find((b) => b.key === args.key)!
	const created: string[] = []
	if (args.fields && block.rows === 'one')
		block.values = { ...block.values, ...args.fields }
	if (block.rows === 'many') {
		for (const row of args.rows ?? []) {
			if (row.id) Object.assign(block.items.find((r) => r.id === row.id)!, row)
			else {
				const id = `N${++server.created}`
				block.items.push({ ...row, id })
				created.push(id)
			}
		}
		if (args.delete_rows)
			block.items = block.items.filter((r) => !args.delete_rows!.includes(r.id))
	}
	server.version++
	server.modified = new Date().toISOString()
	return {
		ok: true,
		data: { blocks_total: 4, blocks_filled: 1, created, empty_cells: [] },
	}
}

function socketStub() {
	const handlers: Record<string, ((data: unknown) => void)[]> = {}
	return {
		on: (e: string, fn: (data: unknown) => void) =>
			(handlers[e] = [...(handlers[e] ?? []), fn]),
		off: (e: string, fn: (data: unknown) => void) =>
			(handlers[e] = (handlers[e] ?? []).filter((f) => f !== fn)),
		emit: (e: string, data: unknown) =>
			(handlers[e] ?? []).forEach((f) => f(data)),
	}
}

const HeaderStub = defineComponent({
	props: { breadcrumbs: Array },
	setup:
		(props, { slots }) =>
		() =>
			h('header', [
				h(
					'nav',
					(props.breadcrumbs as { label: string }[])
						.map((b) => b.label)
						.join(' / ')
				),
				slots.actions?.(),
			]),
})
const Blank = defineComponent({ render: () => h('div', 'elsewhere') })

let socket: ReturnType<typeof socketStub>
let router: Router
let scrolled: Element[]
const mounted: VueWrapper[] = []

async function openPage(path = '/documents/c1/handoff_doc') {
	router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/documents', name: 'Documents', component: Blank },
			{
				path: '/documents/:courseName/:artifact/preview',
				name: 'DocumentPreview',
				component: Blank,
			},
			{
				path: '/documents/:courseName/:artifact/:view?',
				name: 'Document',
				component: DocumentPage,
				props: true,
			},
			{ path: '/courses/:courseName', name: 'CourseDetail', component: Blank },
			{
				path: '/courses/:courseName/learn/:chapterNumber-:lessonNumber',
				name: 'Lesson',
				component: Blank,
			},
		],
	})
	await router.push(path)
	await router.isReady()
	const view = mount(RouterView, {
		attachTo: document.body,
		global: {
			plugins: [router],
			provide: { $socket: socket },
			stubs: { PageHeader: HeaderStub },
			mocks: { __: globalThis.__ },
		},
	})
	mounted.push(view)
	await flushPromises()
	await flushPromises()
	return view
}

const status = () =>
	document.querySelector('[data-testid="save-status"]')!.textContent!.trim()
const toggle = () => document.querySelector<HTMLElement>('[role="switch"]')!
const preview = () =>
	document.querySelector<HTMLElement>('[data-testid="preview-button"]')!
const byText = (selector: string, text: string) =>
	Array.from(document.querySelectorAll<HTMLElement>(selector)).find(
		(el) => el.textContent!.trim() === text
	)
/** The answer whose question reads `label`: its button, by `aria-describedby`. */
function answerOf(label: string) {
	const question = byText('p', label)!
	return document.querySelector<HTMLElement>(
		`[aria-describedby~="${question.id}"], [aria-labelledby~="${question.id}"]`
	)
}

beforeEach(() => {
	server.doc = {
		course: 'c1',
		artifact: 'handoff_doc',
		title: 'Регламент передачи',
		purpose: 'Как работа переходит из рук в руки.',
		blocks: blocks(),
	}
	server.version = 1
	server.modified = '2026-12-01T10:00:00'
	server.readFails = false
	server.reads = 0
	server.params = null
	server.created = 0
	server.mapGate = Promise.resolve()
	session.isLoggedIn = true
	screen.width = 1280
	socket = socketStub()
	call.mockReset()
	call.mockImplementation(async (_method: string, args: never) => apply(args))
	toast.success.mockReset()
	toast.error.mockReset()
	scrolled = []
	Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
		scrolled.push(this)
	})
	vi.spyOn(document, 'hasFocus').mockReturnValue(true)
})

afterEach(() => {
	for (const view of mounted.splice(0)) view.unmount()
	vi.restoreAllMocks()
	document.body.innerHTML = ''
})

describe('the course document page', () => {
	it('draws every section in the document’s order', async () => {
		await openPage()
		const sections = Array.from(
			document.querySelectorAll('article section[id]')
		)
		expect(sections.map((s) => s.id)).toEqual([
			'section-deal',
			'section-handoffs',
			'section-summary',
			'section-later',
		])
		expect(
			Array.from(document.querySelectorAll('article section[id] h2')).map(
				(h2) => h2.textContent!.replace(/\s+/g, ' ').trim()
			)
		).toEqual(['1 Договорённость', '2 Передачи и сбои', '3 Итог', '4 Потом'])
	})

	// Drawn, not typed: a typed «·» would open the line when the course and
	// the date wrap on a phone.
	it('lists the course and the date with no separator in the text', async () => {
		await openPage()
		const meta = document.querySelector('[data-testid="document-meta"]')!
		expect(
			Array.from(meta.children).map((item) => item.textContent!.trim())
		).toEqual(['Передача работы', expect.stringMatching(/^Changed .*2026/)])
		expect(meta.textContent).not.toContain('·')
	})

	it('heads the document with its title, purpose, progress and course', async () => {
		await openPage()
		expect(document.querySelector('h1')!.textContent).toBe('Регламент передачи')
		const text = document.body.textContent!
		expect(text).toContain('Как работа переходит из рук в руки.')
		expect(text).toContain('Done 1 of 4 sections')
		expect(text).toContain('Передача работы')
		expect(text).toMatch(/Changed .*2026/)
		const segments = document.querySelectorAll(
			'[data-testid="progress"] > span'
		)
		expect(Array.from(segments).map((s) => s.getAttribute('title'))).toEqual([
			'Договорённость',
			'Передачи и сбои',
			'Итог',
			'Потом',
		])
	})

	it('hides empty answers; the switch shows them and opens the gaps panel', async () => {
		await openPage()
		expect(byText('p', 'С кем договорились')).toBeUndefined()
		expect(byText('h2', 'What is left to fill in')).toBeUndefined()
		const control = toggle()
		expect(control.getAttribute('aria-checked')).toBe('false')
		// The required gaps: «С кем договорились» and the first row's «Мера».
		expect(control.textContent).toContain('2')
		control.click()
		await flushPromises()
		expect(control.getAttribute('aria-checked')).toBe('true')
		expect(answerOf('С кем договорились')?.textContent).toContain(
			'Add an answer'
		)
		expect(byText('h2', 'What is left to fill in')).toBeDefined()
	})

	it('names a conditional answer required only once its condition is filled', async () => {
		await openPage()
		toggle().click()
		await flushPromises()
		expect(answerOf('Причина')!.textContent).not.toContain('needed')
		server.doc.blocks[0].rows === 'one' &&
			(server.doc.blocks[0].values.kind = 'Сбой')
		server.version++
		socket.emit('artifact_updated', { course: 'c1', artifact: 'handoff_doc' })
		await flushPromises()
		expect(answerOf('Причина')!.textContent).toContain(
			'needed since “Вид сбоя” is filled'
		)
	})

	it('opens the field on a click on an answer', async () => {
		await openPage()
		answerOf('Кто отвечает')!.click()
		await flushPromises()
		const field = document.querySelector('textarea')!
		expect(field.value).toBe('Марина')
		expect(document.activeElement).toBe(field)
	})

	it('labels an answer short to read, and its field by the question in full', async () => {
		const deal = server.doc.blocks[0]
		deal.columns[0] = {
			...deal.columns[0],
			title: 'Кто отвечает: имя того, кто держит договорённость',
		}
		await openPage()
		expect(
			byText('p', 'Кто отвечает: имя того, кто держит договорённость')
		).toBe(undefined)
		answerOf('Кто отвечает')!.click()
		await flushPromises()
		const field = document.querySelector('textarea')!
		const named = document.getElementById(
			field.getAttribute('aria-labelledby')!
		)!
		expect(named.textContent!.trim()).toBe(
			'Кто отвечает: имя того, кто держит договорённость'
		)
		expect(byText('p', 'Кто отвечает')).toBeUndefined()
	})

	it('scrolls to the section the address names, the focus with it', async () => {
		await openPage('/documents/c1/handoff_doc/summary')
		expect(scrolled.map((el) => el.id)).toEqual(['section-summary'])
		expect(document.activeElement?.id).toBe('section-summary')
	})

	it('lands only once the lesson lines are on the page', async () => {
		let answer!: () => void
		server.mapGate = new Promise<void>((resolve) => (answer = resolve))
		const landedWith: boolean[] = []
		Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
			scrolled.push(this)
			landedWith.push(document.body.textContent!.includes('Lesson 4'))
		})
		await openPage('/documents/c1/handoff_doc/summary')
		answer()
		await flushPromises()
		expect(scrolled.map((el) => el.id)).toEqual(['section-summary'])
		expect(landedWith).toEqual([true])
	})

	it('leaves the focus alone when the address names no place', async () => {
		await openPage()
		expect(document.activeElement).toBe(document.body)
	})

	it('takes the focus to a record the address names', async () => {
		await openPage('/documents/c1/handoff_doc#record-handoffs-A2')
		expect(document.activeElement?.id).toBe('record-handoffs-A2')
	})

	it('opens at the top for a section it does not know', async () => {
		await openPage('/documents/c1/handoff_doc/gone')
		expect(scrolled.map((el) => el.getAttribute('data-testid'))).toEqual([
			'document-page',
		])
	})

	it('goes back to the top when the address no longer names a place', async () => {
		await openPage('/documents/c1/handoff_doc/summary')
		await router.push('/documents/c1/handoff_doc')
		await flushPromises()
		expect(
			scrolled.map((el) => el.id || el.getAttribute('data-testid'))
		).toEqual(['section-summary', 'document-page'])
	})

	it('takes an old #block- link to its section', async () => {
		await openPage('/documents/c1/handoff_doc#block-handoffs')
		expect(scrolled.map((el) => el.id)).toEqual(['section-handoffs'])
	})

	it('opens the collapsed card a #record- link names', async () => {
		await openPage('/documents/c1/handoff_doc#record-handoffs-A2')
		expect(scrolled.map((el) => el.id)).toEqual(['record-handoffs-A2'])
		const card = document.querySelector('#record-handoffs-A2 h3 > button')!
		expect(card.getAttribute('aria-expanded')).toBe('true')
	})

	it('lets a link from the contents win over the section in the path', async () => {
		// Opened in a new tab from a page the lesson opened at «summary».
		await openPage('/documents/c1/handoff_doc/summary#section-later')
		expect(scrolled.map((el) => el.id)).toEqual(['section-later'])
	})

	it('scrolls again when the address changes on the page', async () => {
		await openPage()
		scrolled = []
		await router.push('/documents/c1/handoff_doc/later')
		await flushPromises()
		expect(scrolled.map((el) => el.id)).toEqual(['section-later'])
	})
})

describe('another document opened on the same page', () => {
	it('waits for its own course map rather than show the last course’s', async () => {
		await openPage()
		expect(document.body.textContent).toContain('Передача работы')
		let answer!: () => void
		server.mapGate = new Promise<void>((resolve) => (answer = resolve))
		await router.push('/documents/c2/other_doc')
		await flushPromises()
		expect(document.body.textContent).not.toContain('Передача работы')
		expect(document.querySelector('article')).toBeNull()
		answer()
		await flushPromises()
		expect(document.body.textContent).toContain('Второй курс')
	})

	it('waits again for the map of a course it comes back to', async () => {
		const down = Promise.reject(new Error('down'))
		down.catch(() => {})
		server.mapGate = down
		await openPage()
		expect(document.querySelector('article')).not.toBeNull()
		server.mapGate = new Promise(() => {})
		await router.push('/documents/c2/other_doc')
		await flushPromises()
		let answer!: () => void
		server.mapGate = new Promise<void>((resolve) => (answer = resolve))
		await router.push('/documents/c1/handoff_doc')
		await flushPromises()
		expect(document.querySelector('article')).toBeNull()
		answer()
		await flushPromises()
		expect(document.querySelector('article')).not.toBeNull()
		expect(document.body.textContent).toContain('Lesson 4')
	})

	it('opens with the contents shut', async () => {
		screen.width = 800
		await openPage()
		const button = () =>
			document.querySelector<HTMLElement>(
				'[aria-controls="document-contents-panel"]'
			)!
		button().click()
		await flushPromises()
		expect(button().getAttribute('aria-expanded')).toBe('true')
		await router.push('/documents/c2/other_doc')
		await flushPromises()
		expect(button().getAttribute('aria-expanded')).toBe('false')
		expect(document.getElementById('document-contents-panel')).toBeNull()
	})
})

describe('the save status', () => {
	async function editOwner(text: string) {
		answerOf('Кто отвечает')!.click()
		await flushPromises()
		const field = document.querySelector('textarea')!
		field.value = text
		field.dispatchEvent(new Event('input'))
		await flushPromises()
		byText('button', 'Save')!.click()
	}

	it('says «Saving…», then «Saved at …» once the server took it', async () => {
		let land!: () => void
		call.mockImplementation(
			(_m: string, args: never) =>
				new Promise((resolve) => (land = () => resolve(apply(args))))
		)
		await openPage()
		expect(status()).toBe('')
		await editOwner('Олег')
		await flushPromises()
		expect(status()).toBe('Saving…')
		land()
		await flushPromises()
		expect(status()).toMatch(/^Saved at \S/)
	})

	it('says «Not saved» when the server refused the write', async () => {
		call.mockResolvedValue({ ok: false, error: { message: 'Нельзя' } })
		await openPage()
		await editOwner('Олег')
		await flushPromises()
		expect(status()).toBe('Not saved')
	})

	it('says when the agent wrote, as the live update brings it', async () => {
		await openPage()
		server.doc.blocks[3].rows === 'one' &&
			(server.doc.blocks[3].values = { text: 'Агент' })
		server.version++
		socket.emit('artifact_updated', { course: 'c1', artifact: 'handoff_doc' })
		await flushPromises()
		expect(status()).toMatch(/^The agent wrote at \S/)
	})

	it('keeps «Not saved» over the agent’s write while a refused text waits', async () => {
		call.mockResolvedValue({ ok: false, error: { message: 'Нельзя' } })
		await openPage()
		await editOwner('Олег')
		await flushPromises()
		server.doc.blocks[3].rows === 'one' &&
			(server.doc.blocks[3].values = { text: 'Агент' })
		server.version++
		socket.emit('artifact_updated', { course: 'c1', artifact: 'handoff_doc' })
		await flushPromises()
		expect(document.body.textContent).toContain('Агент')
		expect(status()).toBe('Not saved')
	})

	it('gives the student a text whose record was deleted under it', async () => {
		await openPage()
		const card = document.querySelector('#record-handoffs-A1')!
		const step = Array.from(card.querySelectorAll('p')).find(
			(p) => p.textContent === 'Передача'
		)!
		document
			.querySelector<HTMLElement>(`[aria-describedby~="${step.id}"]`)!
			.click()
		await flushPromises()
		const field = document.querySelector('textarea')!
		field.value = 'Замеры цеху'
		field.dispatchEvent(new Event('input'))
		await flushPromises()
		if (server.doc.blocks[1].rows === 'many')
			server.doc.blocks[1].items = server.doc.blocks[1].items.slice(1)
		server.version++
		socket.emit('artifact_updated', { course: 'c1', artifact: 'handoff_doc' })
		await flushPromises()
		expect(toast.error).toHaveBeenCalledTimes(1)
		const [message, options] = toast.error.mock.calls[0] as [
			{ children: string; props: { class: string } },
			{ duration: number; closeButton: boolean }
		]
		expect(message.children).toBe(
			'This record was deleted while you were writing. Your text: “Замеры цеху”'
		)
		// The toast is the only place the text is left: it waits to be closed.
		expect(options).toEqual({ duration: Infinity, closeButton: true })
		// A long text scrolls within it rather than push the close button out.
		expect(message.props.class).toContain('max-h-[40vh]')
		expect(message.props.class).toContain('overflow-y-auto')
	})

	it('reads nothing for a guest, and asks them to log in', async () => {
		session.isLoggedIn = false
		await openPage()
		expect(server.reads).toBe(0)
		expect(document.body.textContent).toContain('Log in')
		expect(document.querySelector('article section')).toBeNull()
	})

	it('tells a failed load once', async () => {
		server.readFails = true
		await openPage()
		expect(toast.error).toHaveBeenCalledTimes(1)
		expect(toast.error).toHaveBeenCalledWith('Could not load the document')
	})
})

describe('the header', () => {
	it('keeps the contents beside the document on a wide screen', async () => {
		await openPage()
		expect(
			document.querySelector('[aria-controls="document-contents-panel"]')
		).toBeNull()
		expect(
			document.querySelector('nav[aria-label="Document contents"]')
		).not.toBeNull()
	})

	it('slides the contents out from a header button below 900px', async () => {
		screen.width = 800
		await openPage()
		const button = document.querySelector<HTMLElement>(
			'[aria-controls="document-contents-panel"]'
		)!
		expect(button.getAttribute('aria-expanded')).toBe('false')
		button.click()
		await flushPromises()
		expect(button.getAttribute('aria-expanded')).toBe('true')
		expect(document.getElementById('document-contents-panel')).not.toBeNull()
	})

	// learning-services#949: the downloads moved to the preview. No space in
	// the address: the preview chooses it as this page does.
	it('leads to the preview, where the document is downloaded', async () => {
		await openPage()
		expect(document.querySelector('[data-testid="downloads"]')).toBeNull()
		const link = preview()
		expect(link.textContent!.trim()).toBe('Preview and PDF')
		expect(link.getAttribute('href')).toBe('/documents/c1/handoff_doc/preview')
		link.click()
		await flushPromises()
		expect(router.currentRoute.value.name).toBe('DocumentPreview')
		expect(router.currentRoute.value.query).toEqual({})
	})

	// learning-services#961: a link the agent sends back names the space the
	// document is in; the page reads that space's document, writes to it, and
	// the preview shows the same copy.
	it('opens the document in the space its address names', async () => {
		await openPage('/documents/c1/handoff_doc?space=acme#section-deal')
		expect(server.params).toEqual(
			expect.objectContaining({
				course: 'c1',
				artifact: 'handoff_doc',
				space: 'acme',
			})
		)
		answerOf('Кто отвечает')!.click()
		await flushPromises()
		const field = document.querySelector('textarea')!
		field.value = 'Олег'
		field.dispatchEvent(new Event('input'))
		byText('button', 'Save')!.click()
		await flushPromises()
		expect(call).toHaveBeenCalledWith(
			'lms_frappe_app.api.student.update_artifact',
			expect.objectContaining({ key: 'deal', space: 'acme' })
		)
		expect(preview().getAttribute('href')).toBe(
			'/documents/c1/handoff_doc/preview?space=acme'
		)
	})

	// The page's `.sr-only` words are positioned: with no positioned box up
	// to the app's scrolling `main`, they hang off the root, the whole app
	// grows taller and wider than the window and scrolls with the page —
	// the sidebar and the sticky header with it.
	it('holds what it positions inside itself', async () => {
		await openPage()
		expect(
			document.querySelector('[data-testid="document-page"]')!.classList
		).toContain('relative')
	})

	describe('in the room the page has', () => {
		// The width the page is given, as a ResizeObserver reports it.
		const jsdomOwn = globalThis.ResizeObserver
		function pageWidth(width: number) {
			globalThis.ResizeObserver = class {
				constructor(private report: ResizeObserverCallback) {}
				observe(target: Element) {
					this.report(
						[{ target, contentRect: { width } } as ResizeObserverEntry],
						this as unknown as ResizeObserver
					)
				}
				unobserve() {}
				disconnect() {}
			} as unknown as typeof ResizeObserver
		}
		afterEach(() => {
			if (jsdomOwn) globalThis.ResizeObserver = jsdomOwn
			else Reflect.deleteProperty(globalThis, 'ResizeObserver')
		})

		async function saved() {
			answerOf('Кто отвечает')!.click()
			await flushPromises()
			const field = document.querySelector('textarea')!
			field.value = 'Олег'
			field.dispatchEvent(new Event('input'))
			await flushPromises()
			byText('button', 'Save')!.click()
			await flushPromises()
		}
		const words = () =>
			document.querySelector('[data-testid="save-status"] span:last-child')!

		it('keeps the header short beside the sidebar on a tablet', async () => {
			// 768px less the 224px sidebar.
			pageWidth(544)
			await openPage()
			await saved()
			expect(toggle().textContent).toContain('Unfilled')
			expect(toggle().textContent).not.toContain('Show unfilled')
			expect(preview().textContent!.trim()).toBe('PDF')
			expect(
				document.querySelector('[data-testid="save-status"] .rounded-full')
			).not.toBeNull()
			expect(words().classList).toContain('sr-only')
		})

		it('marks «Not saved» by its sign, not by colour alone', async () => {
			pageWidth(544)
			call.mockResolvedValue({ ok: false, error: { message: 'Нельзя' } })
			await openPage()
			await saved()
			expect(status()).toBe('Not saved')
			const box = document.querySelector('[data-testid="save-status"]')!
			expect(box.querySelector('.rounded-full')).toBeNull()
			expect(box.querySelector('.lucide-circle-alert')).not.toBeNull()
			expect(box.getAttribute('title')).toBe('Not saved')
		})

		// «Preview and PDF» is wider than «Download» was: the header says it
		// short a little earlier, and the breadcrumbs keep their room.
		it('says «PDF» just above the old 800px', async () => {
			pageWidth(860)
			await openPage()
			expect(preview().textContent!.trim()).toBe('PDF')
			expect(toggle().textContent).toContain('Unfilled')
		})

		it('says «Preview and PDF» from 880px', async () => {
			pageWidth(880)
			await openPage()
			expect(preview().textContent!.trim()).toBe('Preview and PDF')
		})

		it('says it all where there is room', async () => {
			pageWidth(1056)
			await openPage()
			await saved()
			expect(toggle().textContent).toContain('Show unfilled')
			expect(preview().textContent!.trim()).toBe('Preview and PDF')
			expect(
				document.querySelector('[data-testid="save-status"] .rounded-full')
			).toBeNull()
			expect(words().classList).not.toContain('sr-only')
		})
	})

	it('names the document in the breadcrumbs', async () => {
		await openPage()
		expect(document.querySelector('header nav')!.textContent).toBe(
			'My documents / Регламент передачи'
		)
	})
})

describe('«Return»', () => {
	const toastBox = () => document.querySelector('[data-testid="undo-toast"]')

	it('brings a discarded edit back by Ctrl+Z', async () => {
		await openPage()
		answerOf('Кто отвечает')!.click()
		await flushPromises()
		const field = document.querySelector('textarea')!
		field.value = 'Олег'
		field.dispatchEvent(new Event('input'))
		await flushPromises()
		byText('button', 'Discard')!.click()
		await flushPromises()
		document.body.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })
		)
		await flushPromises()
		expect(document.querySelector('textarea')!.value).toBe('Олег')
		expect(toastBox()).toBeNull()
	})

	it('offers a deleted record back once the server took the deletion', async () => {
		let deleted!: () => void
		call.mockImplementation((_m: string, args: { delete_rows?: string[] }) =>
			args.delete_rows
				? new Promise(
						(resolve) => (deleted = () => resolve(apply(args as never)))
				  )
				: Promise.resolve(apply(args as never))
		)
		await openPage()
		const card = document.querySelector('#record-handoffs-A1')!
		Array.from(card.querySelectorAll('button'))
			.find((b) => b.textContent!.trim() === 'Delete record')!
			.click()
		await flushPromises()
		expect(toastBox()).toBeNull()
		deleted()
		await flushPromises()
		expect(toastBox()!.textContent).toContain(
			'Record “Замеры менеджеру” deleted'
		)
		Array.from(toastBox()!.querySelectorAll('button'))
			.find((b) => b.textContent!.trim() === 'Return')!
			.click()
		await flushPromises()
		expect(call).toHaveBeenLastCalledWith(
			'lms_frappe_app.api.student.update_artifact',
			expect.objectContaining({
				key: 'handoffs',
				rows: [{ step: 'Замеры менеджеру' }],
			})
		)
		expect(toastBox()).toBeNull()
	})

	it('offers the return again when the record did not come back', async () => {
		await openPage()
		const card = document.querySelector('#record-handoffs-A1')!
		Array.from(card.querySelectorAll('button'))
			.find((b) => b.textContent!.trim() === 'Delete record')!
			.click()
		await flushPromises()
		const take = (label: string) =>
			Array.from(toastBox()!.querySelectorAll('button'))
				.find((b) => b.textContent!.trim() === label)!
				.click()
		call.mockImplementationOnce(async () => ({
			ok: false,
			error: { message: 'Нет связи' },
		}))
		take('Return')
		await flushPromises()
		expect(toastBox()!.textContent).toContain(
			'Record “Замеры менеджеру” did not come back'
		)
		take('Try again')
		await flushPromises()
		expect(call).toHaveBeenLastCalledWith(
			'lms_frappe_app.api.student.update_artifact',
			expect.objectContaining({
				key: 'handoffs',
				rows: [{ step: 'Замеры менеджеру' }],
			})
		)
		expect(document.querySelector('#record-handoffs-A1')).toBeNull()
		expect(document.body.textContent).toContain('Замеры менеджеру')
		expect(toastBox()).toBeNull()
	})

	it('offers a discarded edit back, and brings the draft', async () => {
		await openPage()
		answerOf('Кто отвечает')!.click()
		await flushPromises()
		const field = document.querySelector('textarea')!
		field.value = 'Олег'
		field.dispatchEvent(new Event('input'))
		await flushPromises()
		byText('button', 'Discard')!.click()
		await flushPromises()
		expect(document.querySelector('textarea')).toBeNull()
		expect(toastBox()!.textContent).toContain('Edit discarded')
		Array.from(toastBox()!.querySelectorAll('button'))
			.find((b) => b.textContent!.trim() === 'Return')!
			.click()
		await flushPromises()
		expect(document.querySelector('textarea')!.value).toBe('Олег')
	})

	it('keeps the offer while an answer in conflict holds the draft back', async () => {
		await openPage()
		answerOf('Кто отвечает')!.click()
		await flushPromises()
		let field = document.querySelector('textarea')!
		field.value = 'Олег'
		field.dispatchEvent(new Event('input'))
		await flushPromises()
		byText('button', 'Discard')!.click()
		await flushPromises()
		// Another answer opened, and the agent writes into it meanwhile.
		const step = Array.from(
			document.querySelectorAll('#record-handoffs-A1 p')
		).find((p) => p.textContent === 'Передача')!
		document
			.querySelector<HTMLElement>(`[aria-describedby~="${step.id}"]`)!
			.click()
		await flushPromises()
		field = document.querySelector('textarea')!
		if (server.doc.blocks[1].rows === 'many')
			server.doc.blocks[1].items[0].step = 'Агент'
		server.version++
		socket.emit('artifact_updated', { course: 'c1', artifact: 'handoff_doc' })
		await flushPromises()
		expect(document.body.textContent).toContain(
			'While you were writing, the agent changed this answer'
		)
		Array.from(toastBox()!.querySelectorAll('button'))
			.find((b) => b.textContent!.trim() === 'Return')!
			.click()
		await flushPromises()
		expect(document.activeElement).toBe(field)
		expect(toastBox()!.textContent).toContain('Edit discarded')
	})

	it('takes no clicks while the contents slide over it', async () => {
		screen.width = 800
		await openPage()
		answerOf('Кто отвечает')!.click()
		await flushPromises()
		const field = document.querySelector('textarea')!
		field.value = 'Олег'
		field.dispatchEvent(new Event('input'))
		await flushPromises()
		byText('button', 'Discard')!.click()
		await flushPromises()
		const region = toastBox()!.parentElement!
		expect(region.hasAttribute('inert')).toBe(false)
		document
			.querySelector<HTMLElement>('[aria-controls="document-contents-panel"]')!
			.click()
		await flushPromises()
		expect(region.hasAttribute('inert')).toBe(true)
	})

	it('keeps one offer at a time', async () => {
		await openPage()
		for (const text of ['Олег', 'Анна']) {
			answerOf('Кто отвечает')!.click()
			await flushPromises()
			const field = document.querySelector('textarea')!
			field.value = text
			field.dispatchEvent(new Event('input'))
			await flushPromises()
			byText('button', 'Discard')!.click()
			await flushPromises()
		}
		expect(
			document.querySelectorAll('[data-testid="undo-toast"]')
		).toHaveLength(1)
	})
})

describe('leaving with an open edit', () => {
	async function typeOwner(text: string) {
		answerOf('Кто отвечает')!.click()
		await flushPromises()
		const field = document.querySelector('textarea')!
		field.value = text
		field.dispatchEvent(new Event('input'))
		await flushPromises()
	}

	it('saves the draft before it goes', async () => {
		await openPage()
		await typeOwner('Олег')
		await router.push('/documents')
		await flushPromises()
		expect(call).toHaveBeenCalledWith(
			'lms_frappe_app.api.student.update_artifact',
			expect.objectContaining({ key: 'deal', fields: { owner: 'Олег' } })
		)
		expect(router.currentRoute.value.name).toBe('Documents')
	})

	it('asks before leaving a text the server refused', async () => {
		call.mockResolvedValue({ ok: false, error: { message: 'Нельзя' } })
		const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
		await openPage()
		await typeOwner('Олег')
		await router.push('/documents')
		await flushPromises()
		expect(confirm).toHaveBeenCalledTimes(1)
		expect(router.currentRoute.value.name).toBe('Document')
	})

	it('asks rather than waits for a save that does not come back', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		try {
			const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
			await openPage()
			await typeOwner('Олег')
			call.mockImplementation(() => new Promise(() => {}))
			void router.push('/documents')
			await flushPromises()
			expect(confirm).not.toHaveBeenCalled()
			await vi.advanceTimersByTimeAsync(8000)
			await flushPromises()
			expect(confirm).toHaveBeenCalledTimes(1)
			expect(router.currentRoute.value.name).toBe('Document')
		} finally {
			vi.useRealTimers()
		}
	})

	// The preview shows what the server holds: the text typed goes there
	// first, as on any way out of the page.
	// Not only written as the page goes: the preview opens once the server
	// has the text.
	it('saves the draft before it opens the preview', async () => {
		await openPage()
		await typeOwner('Олег')
		let answer = (_: unknown) => {}
		call.mockImplementation(
			(_method: string, args: never) =>
				new Promise((resolve) => (answer = () => resolve(apply(args))))
		)
		preview().click()
		await flushPromises()
		expect(call).toHaveBeenCalledWith(
			'lms_frappe_app.api.student.update_artifact',
			expect.objectContaining({ key: 'deal', fields: { owner: 'Олег' } })
		)
		expect(router.currentRoute.value.name).toBe('Document')
		answer(null)
		await flushPromises()
		expect(router.currentRoute.value.name).toBe('DocumentPreview')
	})

	it('leaves without asking when nothing is unsaved', async () => {
		const confirm = vi.spyOn(window, 'confirm')
		await openPage()
		await router.push('/documents')
		await flushPromises()
		expect(confirm).not.toHaveBeenCalled()
		expect(router.currentRoute.value.name).toBe('Documents')
	})

	it('lets the address change within the document without saving', async () => {
		await openPage()
		await typeOwner('Олег')
		await router.push('/documents/c1/handoff_doc/later')
		await flushPromises()
		expect(call).not.toHaveBeenCalled()
		expect(document.querySelector('textarea')!.value).toBe('Олег')
	})

	it('saves the open draft when the page goes without a route change', async () => {
		// The app swaps its layout at 640px and mounts the page anew.
		const view = await openPage()
		await typeOwner('Олег')
		mounted.splice(mounted.indexOf(view), 1)
		view.unmount()
		await flushPromises()
		expect(call).toHaveBeenCalledWith(
			'lms_frappe_app.api.student.update_artifact',
			expect.objectContaining({ key: 'deal', fields: { owner: 'Олег' } })
		)
	})

	it('writes nothing over the agent when the page goes in a conflict', async () => {
		const view = await openPage()
		await typeOwner('Олег')
		if (server.doc.blocks[0].rows === 'one')
			server.doc.blocks[0].values.owner = 'Агент'
		server.version++
		socket.emit('artifact_updated', { course: 'c1', artifact: 'handoff_doc' })
		await flushPromises()
		expect(document.body.textContent).toContain(
			'While you were writing, the agent changed this answer'
		)
		mounted.splice(mounted.indexOf(view), 1)
		view.unmount()
		await flushPromises()
		expect(call).not.toHaveBeenCalled()
	})

	describe('the page hidden', () => {
		// A phone may end a page in the background without `beforeunload`:
		// switching apps hides it first.
		function hide(state: 'hidden' | 'visible' = 'hidden') {
			vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
			document.dispatchEvent(new Event('visibilitychange'))
		}

		it('saves the open draft', async () => {
			await openPage()
			await typeOwner('Олег')
			hide()
			await flushPromises()
			expect(call).toHaveBeenCalledWith(
				'lms_frappe_app.api.student.update_artifact',
				expect.objectContaining({ key: 'deal', fields: { owner: 'Олег' } })
			)
		})

		it('saves it on `pagehide` too, once', async () => {
			await openPage()
			await typeOwner('Олег')
			window.dispatchEvent(new Event('pagehide'))
			hide()
			await flushPromises()
			expect(call).toHaveBeenCalledTimes(1)
		})

		it('leaves an untouched answer open, and one in conflict unwritten', async () => {
			await openPage()
			answerOf('Кто отвечает')!.click()
			await flushPromises()
			hide()
			await flushPromises()
			expect(document.querySelector('textarea')).not.toBeNull()
			await typeOwner('Олег')
			if (server.doc.blocks[0].rows === 'one')
				server.doc.blocks[0].values.owner = 'Агент'
			server.version++
			socket.emit('artifact_updated', { course: 'c1', artifact: 'handoff_doc' })
			await flushPromises()
			hide()
			await flushPromises()
			expect(call).not.toHaveBeenCalled()
			expect(document.querySelector('textarea')!.value).toBe('Олег')
		})

		it('does not save when the window only loses the focus', async () => {
			await openPage()
			await typeOwner('Олег')
			vi.spyOn(document, 'hasFocus').mockReturnValue(false)
			window.dispatchEvent(new FocusEvent('blur'))
			hide('visible')
			await flushPromises()
			expect(call).not.toHaveBeenCalled()
			expect(document.querySelector('textarea')!.value).toBe('Олег')
		})
	})

	it('holds the tab from closing only while something is unsaved', async () => {
		await openPage()
		const unload = () => {
			const event = new Event('beforeunload', { cancelable: true })
			window.dispatchEvent(event)
			return event.defaultPrevented
		}
		expect(unload()).toBe(false)
		await typeOwner('Олег')
		expect(unload()).toBe(true)
	})
})

// learning-services#953, design §1: what the agent wrote since the student
// last looked — a banner over the sections, marks on the answers.
describe('new from the agent', () => {
	const OWNER = answerBoxId(answerId('deal', 'one', 'owner'))
	const FIX = answerBoxId(answerId('handoffs', 'A2', 'fix'))
	const banner = () =>
		document.querySelector<HTMLElement>('[data-testid="agent-news"]')
	const marks = () =>
		Array.from(document.querySelectorAll('article span')).filter(
			(s) => s.textContent === 'new from the agent'
		)
	const button = (label: string) => byText('button', label)!
	const seen = vi.fn()

	beforeEach(() => {
		// Listed out of order: the page puts them in the document's.
		server.doc.new_since_visit = [
			{ block: 'handoffs', row: 'A2', column: 'fix' },
			{ block: 'deal', row: null, column: 'owner' },
			// A section gone from the schema is not shown.
			{ block: 'gone', row: null, column: 'x' },
		]
		seen.mockReset()
		seen.mockImplementation(() => {
			server.doc.new_since_visit = []
			return { ok: true, data: { seen_at: 'now' } }
		})
		call.mockImplementation(async (method: string, args: never) =>
			method.endsWith('artifact_seen') ? seen(args) : apply(args)
		)
	})

	it('shows nothing when the agent wrote nothing new', async () => {
		delete server.doc.new_since_visit
		await openPage()
		expect(banner()).toBeNull()
		expect(marks()).toEqual([])
	})

	it('counts the new answers and marks them, a collapsed card on its title', async () => {
		await openPage()
		expect(banner()!.textContent).toContain(
			'Since your last visit, the agent added 2 answers.'
		)
		// Named by its line.
		const line = document.getElementById(
			banner()!.getAttribute('aria-labelledby')!
		)!
		expect(line.textContent!.trim()).toBe(
			'Since your last visit, the agent added 2 answers.'
		)
		expect(document.getElementById(OWNER)!.textContent).toContain(
			'new from the agent'
		)
		// A2 starts collapsed: its title says it, to the eye and to its button.
		const card = document.querySelector('#record-handoffs-A2')!
		const chip = card.querySelector('[data-testid="record-new"]')!
		expect(chip.textContent).toBe('new from the agent')
		const toggle = card.querySelector('[aria-expanded="false"]')!
		expect(toggle.getAttribute('aria-describedby')).toBe(chip.id)
	})

	it('goes through them one by one in document order, each losing its mark', async () => {
		await openPage()
		button('Show one by one').click()
		await flushPromises()
		const owner = document.getElementById(OWNER)!
		expect(document.activeElement).toBe(owner.querySelector('button'))
		expect(scrolled).toContain(owner.querySelector('button'))
		expect(owner.textContent).not.toContain('new from the agent')
		expect(banner()!.textContent).toContain('added 1 answer.')
		expect(seen).not.toHaveBeenCalled()

		button('Show one by one').click()
		await flushPromises()
		// The collapsed card opens for it.
		const fix = document.getElementById(FIX)!
		expect(fix.closest('[hidden]')).toBeNull()
		expect(document.activeElement).toBe(fix.querySelector('button'))
		// The last one shown: the document is marked seen up to what it shows.
		expect(seen).toHaveBeenCalledWith({
			course: 'c1',
			artifact: 'handoff_doc',
			space: 'personal',
			modified: '2026-12-01T10:00:00',
		})
		expect(banner()).toBeNull()
		expect(marks()).toEqual([])
	})

	describe('the bar that keeps the next step in reach', () => {
		const bar = () =>
			document.querySelector<HTMLElement>('[data-testid="agent-news-bar"]')
		const inBar = (label: string) =>
			Array.from(bar()!.querySelectorAll('button')).find((b) =>
				b.textContent!.includes(label)
			)!

		beforeEach(() => {
			server.doc.new_since_visit = [
				{ block: 'deal', row: null, column: 'owner' },
				{ block: 'handoffs', row: 'A1', column: 'step' },
				{ block: 'handoffs', row: 'A2', column: 'fix' },
			]
		})

		it('comes with the first step and takes the reader to each next one', async () => {
			await openPage()
			expect(bar()).toBeNull()

			button('Show one by one').click()
			await flushPromises()
			// A region of its own, its count said politely as it changes.
			expect(bar()!.tagName).toBe('SECTION')
			expect(bar()!.getAttribute('aria-label')).toBe('New from the agent')
			const count = bar()!.querySelector('[aria-live="polite"]')!
			expect(count.textContent!.trim()).toBe(
				'New from the agent: 2 answers left'
			)
			// Its scroll padding clears it for the keyboard's focus.
			expect(
				document.documentElement.style.getPropertyValue(
					'scroll-padding-block-end'
				)
			).not.toBe('')

			inBar('Next answer').click()
			await flushPromises()
			const step = document.getElementById(
				answerBoxId(answerId('handoffs', 'A1', 'step'))
			)!
			expect(document.activeElement).toBe(step.querySelector('button'))
			expect(scrolled).toContain(step.querySelector('button'))
			expect(count.textContent!.trim()).toBe(
				'New from the agent: 1 answer left'
			)
			expect(seen).not.toHaveBeenCalled()

			inBar('Next answer').click()
			await flushPromises()
			const fix = document.getElementById(FIX)!
			expect(fix.closest('[hidden]')).toBeNull()
			expect(document.activeElement).toBe(fix.querySelector('button'))
			// The last one shown: marked seen, and the bar goes with the banner.
			expect(seen).toHaveBeenCalledTimes(1)
			expect(bar()).toBeNull()
			expect(banner()).toBeNull()
			expect(
				document.documentElement.style.getPropertyValue(
					'scroll-padding-block-end'
				)
			).toBe('')
		})

		it('marks the rest seen and leaves the focus on the answer last shown', async () => {
			await openPage()
			button('Show one by one').click()
			await flushPromises()
			const owner = document.getElementById(OWNER)!.querySelector('button')!
			inBar('Mark as seen').focus()
			inBar('Mark as seen').click()
			await flushPromises()
			expect(seen).toHaveBeenCalledTimes(1)
			expect(bar()).toBeNull()
			expect(banner()).toBeNull()
			expect(marks()).toEqual([])
			expect(document.activeElement).toBe(owner)
		})

		it('stays while marking seen fails, for another try', async () => {
			seen.mockReturnValue({ ok: false, error: { message: 'Нельзя' } })
			await openPage()
			button('Show one by one').click()
			await flushPromises()
			inBar('Mark as seen').click()
			await flushPromises()
			expect(toast.error).toHaveBeenCalledWith('Нельзя')
			expect(bar()!.textContent).toContain('2 answers left')
		})

		it('is not there for «Mark as seen» from the banner alone', async () => {
			await openPage()
			button('Mark as seen').click()
			await flushPromises()
			expect(bar()).toBeNull()
		})

		// Codex review: from the answer a step took the reader to, the bar's
		// buttons are past the rest of the document for a keyboard.
		describe('Alt+N', () => {
			const press = (
				at: EventTarget,
				init: KeyboardEventInit = { key: 'n', code: 'KeyN', altKey: true }
			) => {
				const event = new KeyboardEvent('keydown', {
					bubbles: true,
					cancelable: true,
					...init,
				})
				at.dispatchEvent(event)
				return event
			}
			const step = () =>
				document
					.getElementById(answerBoxId(answerId('handoffs', 'A1', 'step')))!
					.querySelector('button')

			it('takes the next step from the answer the last one reached', async () => {
				await openPage()
				const show = button('Show one by one')
				expect(show.getAttribute('aria-keyshortcuts')).toBe('Alt+N')
				expect(
					document.getElementById(show.getAttribute('aria-describedby')!)!
						.textContent
				).toBe('Next answer: Alt+N')

				expect(press(document.body).defaultPrevented).toBe(true)
				await flushPromises()
				const owner = document.getElementById(OWNER)!.querySelector('button')
				expect(document.activeElement).toBe(owner)
				expect(inBar('Next answer').getAttribute('aria-keyshortcuts')).toBe(
					'Alt+N'
				)
				expect(bar()!.querySelector('kbd')!.textContent).toBe('Alt+N')

				press(owner!)
				await flushPromises()
				expect(document.activeElement).toBe(step())
				// A Mac's ⌥N writes a dead key; a Russian layout's N is «т».
				press(step()!, { key: 'Dead', code: 'KeyN', altKey: true })
				await flushPromises()
				expect(document.activeElement).toBe(
					document.getElementById(FIX)!.querySelector('button')
				)
				expect(seen).toHaveBeenCalledTimes(1)
				expect(bar()).toBeNull()
				// None left: the key is the page's no more.
				expect(press(document.body).defaultPrevented).toBe(false)
			})

			it('leaves the key to a text field and to other modifiers', async () => {
				await openPage()
				answerOf('Кто отвечает')!.click()
				await flushPromises()
				const field = document.querySelector('textarea')!
				expect(press(field).defaultPrevented).toBe(false)
				expect(
					press(document.body, {
						key: 'n',
						code: 'KeyN',
						altKey: true,
						ctrlKey: true,
					}).defaultPrevented
				).toBe(false)
				expect(
					press(document.body, { key: 'n', code: 'KeyN' }).defaultPrevented
				).toBe(false)
				await flushPromises()
				expect(bar()).toBeNull()
			})

			it('is not the page’s under a dialog', async () => {
				await openPage()
				const dialog = document.createElement('div')
				dialog.setAttribute('role', 'dialog')
				dialog.setAttribute('aria-modal', 'true')
				const inside = document.createElement('button')
				dialog.append(inside)
				document.body.append(dialog)
				expect(press(inside).defaultPrevented).toBe(false)
				await flushPromises()
				expect(bar()).toBeNull()
			})
		})
	})

	// Codex review: an answer the agent rewrote after it was shown is new
	// again, and the last one shown is not marked seen without it.
	it('puts an answer the agent rewrote back among the new', async () => {
		await openPage()
		button('Show one by one').click()
		await flushPromises()
		expect(banner()!.textContent).toContain('added 1 answer.')
		if (server.doc.blocks[0].rows === 'one')
			server.doc.blocks[0].values = { owner: 'Олег' }
		server.version++
		socket.emit('artifact_updated', {
			course: 'c1',
			artifact: 'handoff_doc',
			source: 'agent',
		})
		await flushPromises()
		expect(banner()!.textContent).toContain('added 2 answers.')
		expect(document.getElementById(OWNER)!.textContent).toContain(
			'new from the agent'
		)
	})

	it('brings the banner back when marking seen after the last one fails', async () => {
		seen.mockReturnValue({ ok: false, error: { message: 'Нельзя' } })
		await openPage()
		button('Show one by one').click()
		await flushPromises()
		button('Show one by one').click()
		await flushPromises()
		expect(seen).toHaveBeenCalledTimes(1)
		expect(toast.error).toHaveBeenCalledWith('Нельзя')
		expect(banner()!.textContent).toContain('added 1 answer.')
		expect(button('Mark as seen')).toBeTruthy()
	})

	it('skips an answer whose refused text shows in place of the agent’s', async () => {
		await openPage()
		call.mockImplementation(async (method: string, args: never) =>
			method.endsWith('artifact_seen')
				? seen(args)
				: { ok: false, error: { message: 'Нельзя' } }
		)
		answerOf('Кто отвечает')!.click()
		await flushPromises()
		const field = document.querySelector('textarea')!
		field.value = 'Моё'
		field.dispatchEvent(new Event('input'))
		await flushPromises()
		byText('button', 'Save')!.click()
		await flushPromises()
		expect(document.getElementById(OWNER)!.textContent).toContain('Моё')
		button('Show one by one').click()
		await flushPromises()
		expect(document.activeElement).toBe(
			document.getElementById(FIX)!.querySelector('button')
		)
		// Not shown: the owner keeps its mark, nothing is marked seen.
		expect(document.getElementById(OWNER)!.textContent).toContain(
			'new from the agent'
		)
		expect(banner()!.textContent).toContain('added 1 answer.')
		expect(seen).not.toHaveBeenCalled()
	})

	// Codex review: a save on its way shows the student's text; refused, it
	// would stay in place of the agent's, which was never shown.
	it('skips an answer whose save is on its way', async () => {
		await openPage()
		let release!: () => void
		const gate = new Promise<void>((resolve) => (release = resolve))
		call.mockImplementation(async (method: string, args: never) => {
			if (method.endsWith('artifact_seen')) return seen(args)
			await gate
			return { ok: false, error: { message: 'Нельзя' } }
		})
		answerOf('Кто отвечает')!.click()
		await flushPromises()
		const field = document.querySelector('textarea')!
		field.value = 'Моё'
		field.dispatchEvent(new Event('input'))
		await flushPromises()
		byText('button', 'Save')!.click()
		await flushPromises()
		button('Show one by one').click()
		await flushPromises()
		expect(document.activeElement).toBe(
			document.getElementById(FIX)!.querySelector('button')
		)
		// The last one left is the one saving: nothing is marked seen.
		expect(banner()!.textContent).toContain('added 1 answer.')
		expect(seen).not.toHaveBeenCalled()
		release()
		await flushPromises()
		expect(document.getElementById(OWNER)!.textContent).toContain(
			'new from the agent'
		)
		expect(seen).not.toHaveBeenCalled()
	})

	it('skips the answer open for editing', async () => {
		await openPage()
		answerOf('Кто отвечает')!.click()
		await flushPromises()
		expect(document.querySelector('textarea')).not.toBeNull()
		button('Show one by one').click()
		await flushPromises()
		expect(document.activeElement).toBe(
			document.getElementById(FIX)!.querySelector('button')
		)
		expect(banner()!.textContent).toContain('added 1 answer.')
		expect(seen).not.toHaveBeenCalled()
	})

	it('marks them seen with the modified of the document it shows', async () => {
		await openPage()
		const reads = server.reads
		button('Mark as seen').click()
		await flushPromises()
		expect(call).toHaveBeenCalledWith(
			'lms_frappe_app.api.student.artifact_seen',
			{
				course: 'c1',
				artifact: 'handoff_doc',
				space: 'personal',
				modified: '2026-12-01T10:00:00',
			}
		)
		expect(banner()).toBeNull()
		expect(marks()).toEqual([])
		// Read again after it, and the server's list is empty now.
		expect(server.reads).toBeGreaterThan(reads)
		expect(document.activeElement).toBe(document.querySelector('h1'))
	})

	// Codex review: a mark on its way is the document's it was sent for.
	it('does not hold another document’s «Mark as seen» behind the last one’s', async () => {
		let release!: () => void
		const gate = new Promise<void>((resolve) => (release = resolve))
		seen.mockImplementationOnce(async () => {
			await gate
			return { ok: true, data: { seen_at: 'now' } }
		})
		await openPage()
		button('Mark as seen').click()
		await flushPromises()
		expect(seen).toHaveBeenCalledTimes(1)
		await router.push('/documents/c1/other_doc')
		await flushPromises()
		expect(banner()!.textContent).toContain('added 2 answers.')
		button('Mark as seen').click()
		await flushPromises()
		expect(seen).toHaveBeenCalledTimes(2)
		expect(seen).toHaveBeenLastCalledWith(
			expect.objectContaining({ artifact: 'other_doc' })
		)
		expect(banner()).toBeNull()
		// The last one's coming back changes nothing here.
		release()
		await flushPromises()
		expect(banner()).toBeNull()
		expect(button('Show one by one')).toBeUndefined()
	})

	// Codex review: a live read may come in while the mark is on its way,
	// from before it; with no read after the mark, what was marked stays
	// seen in it, and only an answer the agent rewrote since is new.
	it('keeps what it marked seen when the read after the mark fails', async () => {
		let release!: () => void
		const gate = new Promise<void>((resolve) => (release = resolve))
		seen.mockImplementationOnce(async () => {
			await gate
			return { ok: true, data: { seen_at: 'now' } }
		})
		await openPage()
		button('Mark as seen').click()
		await flushPromises()
		if (server.doc.blocks[0].rows === 'one')
			server.doc.blocks[0].values = { owner: 'Олег' }
		server.version++
		socket.emit('artifact_updated', {
			course: 'c1',
			artifact: 'handoff_doc',
			source: 'agent',
		})
		await flushPromises()
		expect(banner()!.textContent).toContain('added 2 answers.')
		server.readFails = true
		release()
		await flushPromises()
		expect(banner()!.textContent).toContain('added 1 answer.')
		expect(document.getElementById(OWNER)!.textContent).toContain(
			'new from the agent'
		)
		expect(document.getElementById(FIX)!.textContent).not.toContain(
			'new from the agent'
		)
	})

	it('keeps them when the server refuses', async () => {
		seen.mockReturnValue({ ok: false, error: { message: 'Нельзя' } })
		await openPage()
		button('Mark as seen').click()
		await flushPromises()
		expect(toast.error).toHaveBeenCalledWith('Нельзя')
		expect(banner()!.textContent).toContain('added 2 answers.')
	})

	it('grows as the agent writes more', async () => {
		await openPage()
		server.doc.new_since_visit = [
			{ block: 'deal', row: null, column: 'owner' },
			{ block: 'handoffs', row: 'A1', column: 'step' },
			{ block: 'handoffs', row: 'A2', column: 'fix' },
		]
		server.version++
		socket.emit('artifact_updated', {
			course: 'c1',
			artifact: 'handoff_doc',
			source: 'agent',
		})
		await flushPromises()
		expect(banner()!.textContent).toContain('added 3 answers.')
		expect(status()).toMatch(/^The agent wrote at \S/)
	})

	it('does not say the agent wrote when the student wrote in another tab', async () => {
		await openPage()
		if (server.doc.blocks[3].rows === 'one')
			server.doc.blocks[3].values = { text: 'Из другой вкладки' }
		server.version++
		socket.emit('artifact_updated', {
			course: 'c1',
			artifact: 'handoff_doc',
			source: 'site',
		})
		await flushPromises()
		expect(document.body.textContent).toContain('Из другой вкладки')
		expect(status()).toBe('')
	})
})

describe('DocUndoToast', () => {
	function offered() {
		const onReturn = vi.fn(() => true)
		const view = mount(DocUndoToast, {
			props: { offer: { id: 1, message: 'Edit discarded', onReturn } },
			attachTo: document.body,
			global: { mocks: { __: globalThis.__ } },
		})
		mounted.push(view)
		return { view, onReturn }
	}
	const box = () =>
		document.querySelector<HTMLElement>('[data-testid="undo-toast"]')!
	const press = (
		on: EventTarget,
		keys: Partial<KeyboardEventInit> = { ctrlKey: true }
	) => {
		const event = new KeyboardEvent('keydown', {
			key: 'z',
			bubbles: true,
			cancelable: true,
			...keys,
		})
		on.dispatchEvent(event)
		return event
	}

	describe('Ctrl+Z', () => {
		it('returns the offer', async () => {
			const { view, onReturn } = offered()
			const event = press(document.body)
			expect(onReturn).toHaveBeenCalledOnce()
			expect(view.emitted('close')).toHaveLength(1)
			expect(event.defaultPrevented).toBe(true)
		})

		it('returns it by ⌘Z as well', () => {
			const { onReturn } = offered()
			press(document.body, { metaKey: true })
			expect(onReturn).toHaveBeenCalledOnce()
		})

		it('leaves a text field its own undo', () => {
			const { onReturn } = offered()
			for (const tag of ['textarea', 'input']) {
				const field = document.body.appendChild(document.createElement(tag))
				expect(press(field).defaultPrevented).toBe(false)
			}
			const editable = document.body.appendChild(document.createElement('div'))
			editable.setAttribute('contenteditable', 'true')
			press(editable)
			expect(onReturn).not.toHaveBeenCalled()
		})

		it('does nothing with no offer', async () => {
			const { view, onReturn } = offered()
			await view.setProps({ offer: null })
			expect(press(document.body).defaultPrevented).toBe(false)
			expect(onReturn).not.toHaveBeenCalled()
		})

		it('does nothing under another dialog, the command palette say', () => {
			const { onReturn } = offered()
			const dialog = document.body.appendChild(document.createElement('div'))
			// As frappe-ui's dialog has it: no `aria-modal`, the focus inside.
			dialog.setAttribute('role', 'dialog')
			const result = dialog.appendChild(document.createElement('button'))
			expect(press(result).defaultPrevented).toBe(false)
			dialog.setAttribute('aria-modal', 'true')
			expect(press(document.body).defaultPrevented).toBe(false)
			expect(onReturn).not.toHaveBeenCalled()
		})

		it('does nothing while a modal is over it', async () => {
			const { view, onReturn } = offered()
			await view.setProps({ blocked: true })
			press(document.body)
			expect(onReturn).not.toHaveBeenCalled()
		})

		it('takes the Z key on a Russian layout as well', () => {
			const { onReturn } = offered()
			press(document.body, { ctrlKey: true, key: 'я', code: 'KeyZ' })
			expect(onReturn).toHaveBeenCalledOnce()
		})

		it('does nothing from inside an open menu, the downloads say', () => {
			const { onReturn } = offered()
			const menu = document.body.appendChild(document.createElement('div'))
			menu.setAttribute('role', 'menu')
			menu.setAttribute('data-dismissable-layer', '')
			const item = menu.appendChild(document.createElement('button'))
			item.focus()
			expect(press(item).defaultPrevented).toBe(false)
			expect(onReturn).not.toHaveBeenCalled()
		})

		it('is not fooled by a hidden dialog, the assistant closed', () => {
			const { onReturn } = offered()
			const panel = document.body.appendChild(document.createElement('div'))
			panel.setAttribute('aria-modal', 'true')
			panel.style.display = 'none'
			press(document.body)
			expect(onReturn).toHaveBeenCalledOnce()
		})

		it('is not Ctrl+Shift+Z, the redo', () => {
			const { onReturn } = offered()
			press(document.body, { ctrlKey: true, shiftKey: true, key: 'Z' })
			expect(onReturn).not.toHaveBeenCalled()
		})

		it('is said on the offer, and read out with it', () => {
			offered()
			expect(box().querySelector('kbd')!.textContent).toBe('Ctrl+Z')
			const region = box().closest('[role="status"]')!
			expect(region.textContent).toContain('To return it, press Ctrl+Z')
		})
	})

	it('goes after eight seconds of being left alone', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		try {
			const { view } = offered()
			await vi.advanceTimersByTimeAsync(7999)
			expect(view.emitted('close')).toBeUndefined()
			await vi.advanceTimersByTimeAsync(1)
			expect(view.emitted('close')).toHaveLength(1)
		} finally {
			vi.useRealTimers()
		}
	})

	it('waits while it is focused, even after the pointer leaves it', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		try {
			const { view } = offered()
			box().querySelector('button')!.focus()
			box().dispatchEvent(new MouseEvent('mouseenter'))
			box().dispatchEvent(new MouseEvent('mouseleave'))
			await vi.advanceTimersByTimeAsync(20000)
			expect(view.emitted('close')).toBeUndefined()
		} finally {
			vi.useRealTimers()
		}
	})

	it('waits while a modal is open over it', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		try {
			const { view } = offered()
			await view.setProps({ blocked: true })
			await vi.advanceTimersByTimeAsync(20000)
			expect(view.emitted('close')).toBeUndefined()
			await view.setProps({ blocked: false })
			await vi.advanceTimersByTimeAsync(8000)
			expect(view.emitted('close')).toHaveLength(1)
		} finally {
			vi.useRealTimers()
		}
	})

	it('waits while it is hovered, even after the focus leaves it', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		try {
			const { view } = offered()
			box().dispatchEvent(new MouseEvent('mouseenter'))
			box().querySelector('button')!.focus()
			box().querySelector('button')!.blur()
			await vi.advanceTimersByTimeAsync(20000)
			expect(view.emitted('close')).toBeUndefined()
		} finally {
			vi.useRealTimers()
		}
	})
})
