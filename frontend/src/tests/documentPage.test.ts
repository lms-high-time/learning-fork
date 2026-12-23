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
// order, each answer edited in place, the save status in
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
		/** The parameters of the course map's last request. */
		mapParams: null as Record<string, unknown> | null,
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
		// The trigger, and each option as a menu item with its description.
		Dropdown: defineComponent({
			props: { options: Array, align: String },
			setup:
				(props, { slots }) =>
				() =>
					h('div', { 'data-testid': 'downloads' }, [
						slots.default?.(),
						...(
							props.options as {
								label: string
								description: string
								onClick: () => void
							}[]
						).map((option) =>
							h(
								'button',
								{
									type: 'button',
									role: 'menuitem',
									onClick: option.onClick,
								},
								[h('span', option.label), h('small', option.description)]
							)
						),
					]),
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
						server.mapParams = params()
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
const download = () =>
	document.querySelector<HTMLElement>('[data-testid="download-button"]')!
const hintsButton = () =>
	document.querySelector<HTMLElement>('[data-testid="hints-button"]')!
/** An option of «Download», by its label. */
const option = (label: string) =>
	Array.from(
		document.querySelectorAll<HTMLElement>(
			'[data-testid="downloads"] [role="menuitem"]'
		)
	).find((item) => item.querySelector('span')!.textContent === label)!
/** The links «Download» clicked for its files, by their address. */
let downloaded: string[] = []
const byText = (selector: string, text: string) =>
	Array.from(document.querySelectorAll<HTMLElement>(selector)).find(
		(el) => el.textContent!.trim() === text
	)
/**
 * The answer `label` names: closed, the button whose paragraph it starts (or
 * that it alone makes up); open, the field its question labels.
 */
function answerOf(label: string) {
	const closed = Array.from(
		document.querySelectorAll<HTMLElement>('button.doc-answer')
	).find((b) => {
		const head = b.querySelector('.doc-answer-runin')?.textContent?.trim()
		return head
			? head === label || head === `${label}.`
			: b.textContent!.trim() === label
	})
	if (closed) return closed
	const question = byText('p', label)
	return question
		? document.querySelector<HTMLElement>(
				`[aria-labelledby~="${question.id}"]`
		  )
		: null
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
	downloaded = []
	localStorage.clear()
	// A link with `download` is the file: kept, not followed. Any other link
	// clicks as it does.
	const click = HTMLAnchorElement.prototype.click
	vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
		this: HTMLAnchorElement
	) {
		if (this.hasAttribute('download')) downloaded.push(this.getAttribute('href')!)
		else click.call(this)
	})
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

	it('heads the document with its title and course', async () => {
		await openPage()
		expect(document.querySelector('h1')!.textContent).toBe('Регламент передачи')
		const text = document.body.textContent!
		expect(text).toContain('Передача работы')
		expect(text).toMatch(/Changed .*2026/)
	})

	// learning-services#963: what the document is for is said to the one about
	// to start it; a started one opens with what it found out.
	describe('what the document is for', () => {
		const PURPOSE = 'Как работа переходит из рук в руки.'
		const emptied = () =>
			blocks().map((block) =>
				block.rows === 'many'
					? { ...block, items: [{ id: 'A1', step: '', fix: '' }] }
					: { ...block, values: {}, filled: false }
			) as DocBlock[]

		it('is said while nothing is written, a blank row or not', async () => {
			server.doc.blocks = emptied()
			await openPage()
			expect(document.querySelector('article header')!.textContent).toContain(
				PURPOSE
			)
		})

		it('is not said once something is written', async () => {
			await openPage()
			expect(document.body.textContent).not.toContain(PURPOSE)
		})

		it('stays until the page is left when the first answer is written', async () => {
			server.doc.blocks = emptied()
			await openPage()
			apply({ key: 'deal', fields: { owner: 'Марина' } })
			socket.emit('artifact_updated', {
				course: 'c1',
				artifact: 'handoff_doc',
				source: 'agent',
			})
			await flushPromises()
			await flushPromises()
			expect(document.body.textContent).toContain('Марина')
			expect(document.body.textContent).toContain(PURPOSE)
		})

		// learning-services#975: a hint the student may ask for at any time.
		it('is said at a started document with the hints on', async () => {
			await openPage()
			expect(document.body.textContent).not.toContain(PURPOSE)
			hintsButton().click()
			await flushPromises()
			expect(document.querySelector('article header')!.textContent).toContain(
				PURPOSE
			)
		})

		it('is asked anew of another document opened on the page', async () => {
			server.doc.blocks = emptied()
			await openPage()
			expect(document.body.textContent).toContain(PURPOSE)
			server.doc.blocks = blocks()
			await router.push('/documents/c1/other_doc')
			await flushPromises()
			await flushPromises()
			expect(document.body.textContent).toContain('Марина')
			expect(document.body.textContent).not.toContain(PURPOSE)
		})
	})

	// learning-services#963, #975: the page does not count what is left of
	// the template; a record asks what it lacks, in its place.
	it('has no progress, no switch and no list of gaps', async () => {
		await openPage()
		expect(document.querySelector('[data-testid="progress"]')).toBeNull()
		expect(document.querySelector('[role="switch"]')).toBeNull()
		const text = document.body.textContent!
		expect(text).not.toContain('Done 1 of 4 sections')
		expect(text).not.toContain('unfilled')
		const gap = answerOf('С кем договорились')!
		expect(gap.closest('#section-deal')).not.toBeNull()
		expect(gap.classList).toContain('doc-answer-prompt')
	})

	it('names a conditional answer required only once its condition is filled', async () => {
		await openPage()
		// Optional while the kind is empty: offered in the record's line.
		expect(answerOf('Причина')).toBeNull()
		expect(
			document.querySelector('#section-deal .doc-record-chip[title="Причина"]')
		).not.toBeNull()
		server.doc.blocks[0].rows === 'one' &&
			(server.doc.blocks[0].values.kind = 'Сбой')
		server.version++
		socket.emit('artifact_updated', { course: 'c1', artifact: 'handoff_doc' })
		await flushPromises()
		const cause = answerOf('Причина')!
		const said = cause
			.getAttribute('aria-describedby')!
			.split(' ')
			.map((id) => document.getElementById(id)?.textContent?.trim())
		expect(said).toContain('needed since “Вид сбоя” is filled')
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
			landedWith.push(!!document.querySelector('[title^="Lesson 4"]'))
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
		expect(document.querySelector('[title^="Lesson 4"]')).not.toBeNull()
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
		expect(
			document
				.querySelector('#record-handoffs-A1')!
				.contains(answerOf('Передача'))
		).toBe(true)
		answerOf('Передача')!.click()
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

	// learning-services#975: one quiet «Download», each format saying what
	// goes into it, and the preview. No space in the address: the preview
	// chooses it as this page does.
	it('offers the three files and the preview under «Download»', async () => {
		await openPage()
		expect(download().textContent!.trim()).toBe('Download')
		const options = Array.from(
			document.querySelectorAll('[data-testid="downloads"] [role="menuitem"]')
		).map((item) => [
			item.querySelector('span')!.textContent,
			item.querySelector('small')!.textContent,
		])
		expect(options).toEqual([
			['PDF', 'To send or print'],
			['Excel workbook (.xlsx)', 'The whole document, as tables'],
			['Markdown (.md)', 'The whole document, as text'],
			['Preview', 'The sheet as its recipient will see it'],
		])
		option('Preview').click()
		await flushPromises()
		expect(router.currentRoute.value.name).toBe('DocumentPreview')
		expect(router.currentRoute.value.query).toEqual({})
	})

	// learning-services#969: the PDF is the file to send, and leaves out what
	// the student keeps for themselves.
	it('says the PDF leaves out the sections for yourself', async () => {
		server.doc.blocks = blocks().map((block, i) =>
			i === 0 ? { ...block, private: true } : block
		)
		await openPage()
		expect(option('PDF').querySelector('small')!.textContent).toBe(
			'To send: without the sections for yourself'
		)
	})

	it('downloads a file by a link, the page left as it is', async () => {
		const confirm = vi.spyOn(window, 'confirm')
		await openPage()
		option('Excel workbook (.xlsx)').click()
		await flushPromises()
		expect(downloaded).toEqual([
			'/api/method/lms_frappe_app.www.artifacts.download?course=c1&artifact=handoff_doc&format=xlsx&space=personal',
		])
		expect(document.querySelector('a[download]')).toBeNull()
		expect(router.currentRoute.value.name).toBe('Document')
		expect(confirm).not.toHaveBeenCalled()
	})

	// The PDF takes seconds to print: a second press meanwhile would only run
	// into the server's limit on PDFs a minute.
	it('takes no second press of the PDF while it is printed', async () => {
		await openPage()
		option('PDF').click()
		await flushPromises()
		option('PDF').click()
		await flushPromises()
		expect(downloaded).toHaveLength(1)
		expect(toast.success).toHaveBeenCalledWith('Preparing PDF…')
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
		expect(server.mapParams).toEqual({ course: 'c1', space: 'acme' })
		option('Markdown (.md)').click()
		await flushPromises()
		expect(downloaded[0]).toMatch(/&space=acme$/)
		option('Preview').click()
		await flushPromises()
		expect(router.currentRoute.value.fullPath).toBe(
			'/documents/c1/handoff_doc/preview?space=acme'
		)
	})

	// Codex review: the course map is the space's too.
	it('asks for the course map again in another space', async () => {
		await openPage('/documents/c1/handoff_doc?space=acme')
		expect(server.mapParams).toEqual({ course: 'c1', space: 'acme' })
		await router.push('/documents/c1/handoff_doc')
		await flushPromises()
		await flushPromises()
		expect(server.mapParams).toEqual({ course: 'c1', space: 'personal' })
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
			expect(download().textContent!.trim()).toBe('')
			expect(download().getAttribute('aria-label')).toBe('Download')
			expect(hintsButton().textContent!.trim()).toBe('')
			expect(hintsButton().getAttribute('aria-label')).toBe('Hints')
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

		it('shows «Download» and «Hints» by their signs just under 720px', async () => {
			pageWidth(719)
			await openPage()
			expect(download().textContent!.trim()).toBe('')
			expect(hintsButton().textContent!.trim()).toBe('')
		})

		it('says «Download» and «Hints» from 720px', async () => {
			pageWidth(720)
			await openPage()
			expect(download().textContent!.trim()).toBe('Download')
			expect(hintsButton().textContent!.trim()).toBe('Hints')
			expect(hintsButton().hasAttribute('aria-label')).toBe(false)
		})

		it('says it all where there is room', async () => {
			pageWidth(1056)
			await openPage()
			await saved()
			expect(download().textContent!.trim()).toBe('Download')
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
		answerOf('Передача')!.click()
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

	// Codex review (#961): another space's copy of the same document is
	// another document — the address's query alone changes.
	it('saves the draft before another space’s copy opens, and asks for a refused one', async () => {
		await openPage()
		await typeOwner('Олег')
		await router.push('/documents/c1/handoff_doc?space=acme')
		await flushPromises()
		expect(call).toHaveBeenCalledWith(
			'lms_frappe_app.api.student.update_artifact',
			expect.objectContaining({ key: 'deal', space: 'personal' })
		)
		expect(router.currentRoute.value.query).toEqual({ space: 'acme' })

		call.mockResolvedValue({ ok: false, error: { message: 'Нельзя' } })
		const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
		await typeOwner('Марина')
		await router.push('/documents/c1/handoff_doc')
		await flushPromises()
		expect(confirm).toHaveBeenCalledTimes(1)
		expect(router.currentRoute.value.query).toEqual({ space: 'acme' })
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
		option('Preview').click()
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

	// The file holds what the student sees: the text typed goes to the server
	// first.
	it('saves the draft before it downloads the file', async () => {
		await openPage()
		await typeOwner('Олег')
		let answer = (_: unknown) => {}
		call.mockImplementation(
			(_method: string, args: never) =>
				new Promise((resolve) => (answer = () => resolve(apply(args))))
		)
		option('Markdown (.md)').click()
		await flushPromises()
		expect(call).toHaveBeenCalledWith(
			'lms_frappe_app.api.student.update_artifact',
			expect.objectContaining({ key: 'deal', fields: { owner: 'Олег' } })
		)
		expect(downloaded).toEqual([])
		answer(null)
		await flushPromises()
		expect(downloaded).toHaveLength(1)
	})

	// Codex review: opening the menu takes the focus out of the field, which
	// saves it — the file waits for that write too.
	it('waits for a save already on its way before the file', async () => {
		await openPage()
		await typeOwner('Олег')
		let answer = (_: unknown) => {}
		call.mockImplementation(
			(_method: string, args: never) =>
				new Promise((resolve) => (answer = () => resolve(apply(args))))
		)
		byText('button', 'Save')!.click()
		await flushPromises()
		option('Excel workbook (.xlsx)').click()
		await flushPromises()
		expect(downloaded).toEqual([])
		answer(null)
		await flushPromises()
		expect(downloaded).toHaveLength(1)
	})

	it('holds the file back while an edit is not saved', async () => {
		await openPage()
		await typeOwner('Олег')
		call.mockResolvedValue({ ok: false, error: { message: 'Нельзя' } })
		option('PDF').click()
		await flushPromises()
		expect(downloaded).toEqual([])
		expect(toast.error).toHaveBeenCalledWith(
			'An edit is not saved: the file would leave it out. Save it first.'
		)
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
// last looked — a banner over the sections that lists the records it
// changed (learning-services#961), marks on the answers.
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
	const lines = () =>
		Array.from(banner()?.querySelectorAll('li') ?? []).map((li) =>
			li.textContent!.replace(/\s+/g, ' ').trim()
		)
	const link = (title: string) =>
		Array.from(banner()!.querySelectorAll<HTMLAnchorElement>('li a')).find(
			(a) => a.textContent!.trim() === title
		)!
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
		// Answers, as «My documents» and the course page count them.
		const line = document.getElementById(
			banner()!.getAttribute('aria-labelledby')!
		)!
		expect(line.textContent!.trim()).toBe(
			'Since your last visit, the agent added 2 answers:'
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

	it('lists the records it changed in document order, with what changed', async () => {
		server.doc.new_since_visit = [
			{ block: 'handoffs', row: 'A2', column: 'fix' },
			{ block: 'deal', row: null, column: 'owner' },
			{ block: 'handoffs', row: 'A2', column: 'step' },
		]
		await openPage()
		expect(banner()!.textContent).toContain('the agent added 3 answers:')
		// The line, the list it explains, then «Mark as seen»: the order a
		// phone shows them in (from 640px the button moves up beside the line).
		expect(
			Array.from(banner()!.children).map((el) =>
				el.tagName === 'UL' ? 'list' : el.textContent!.trim()
			)
		).toEqual([
			'Since your last visit, the agent added 3 answers:',
			'list',
			'Mark as seen',
		])
		// A «one» by its section, a row by its section and title; the answers
		// by their short labels, in the record's order.
		expect(lines()).toEqual([
			'Договорённость, Кто отвечает',
			'Передачи и сбои → Счёт бухгалтерии, Передача, Мера',
		])
		expect(link('Договорённость').getAttribute('href')).toBe('#section-deal')
		expect(
			link('Передачи и сбои → Счёт бухгалтерии').getAttribute('href')
		).toBe('#record-handoffs-A2')
	})

	it('takes the reader to a record, its marks gone, and marks the document seen once all are opened', async () => {
		await openPage()
		link('Передачи и сбои → Счёт бухгалтерии').click()
		await flushPromises()
		// The collapsed card opens; the reader and the focus go to it.
		const card = document.getElementById('record-handoffs-A2')!
		expect(document.getElementById(FIX)!.closest('[hidden]')).toBeNull()
		expect(document.activeElement).toBe(card)
		expect(scrolled).toContain(card)
		expect(document.getElementById(FIX)!.textContent).not.toContain(
			'new from the agent'
		)
		// The line goes; the count follows it.
		expect(lines()).toEqual(['Договорённость, Кто отвечает'])
		expect(banner()!.textContent).toContain('added 1 answer:')
		expect(seen).not.toHaveBeenCalled()

		link('Договорённость').click()
		await flushPromises()
		expect(document.activeElement).toBe(document.getElementById('section-deal'))
		// The last one opened: the document is marked seen up to what it shows.
		expect(seen).toHaveBeenCalledWith({
			course: 'c1',
			artifact: 'handoff_doc',
			space: 'personal',
			modified: '2026-12-01T10:00:00',
		})
		expect(banner()).toBeNull()
		expect(marks()).toEqual([])
	})

	it('leaves a link opened in another tab to the browser', async () => {
		await openPage()
		const event = new MouseEvent('click', {
			bubbles: true,
			cancelable: true,
			ctrlKey: true,
		})
		link('Договорённость').dispatchEvent(event)
		await flushPromises()
		expect(event.defaultPrevented).toBe(false)
		expect(lines()).toHaveLength(2)
		expect(document.getElementById(OWNER)!.textContent).toContain(
			'new from the agent'
		)
	})

	it('shows the first records of a long list, the rest on demand', async () => {
		if (server.doc.blocks[1].rows === 'many')
			for (let i = 3; i <= 8; i++)
				server.doc.blocks[1].items.push({
					id: `A${i}`,
					step: `Передача ${i}`,
					fix: 'Мера',
				})
		server.doc.new_since_visit = [
			{ block: 'deal', row: null, column: 'owner' },
			...[1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({
				block: 'handoffs',
				row: `A${i}`,
				column: 'fix',
			})),
		]
		await openPage()
		expect(lines()).toHaveLength(5)
		const more = button('4 more records')
		expect(more.getAttribute('aria-expanded')).toBe('false')
		more.click()
		await flushPromises()
		expect(lines()).toHaveLength(9)
		expect(button('4 more records')).toBeUndefined()
		// The focus goes on to the first record that came into view.
		expect(document.activeElement).toBe(link('Передачи и сбои → Передача 5'))
	})

	it('lists all of a list one longer than it shows at first', async () => {
		if (server.doc.blocks[1].rows === 'many')
			for (let i = 3; i <= 6; i++)
				server.doc.blocks[1].items.push({ id: `A${i}`, step: `П ${i}` })
		server.doc.new_since_visit = [1, 2, 3, 4, 5, 6].map((i) => ({
			block: 'handoffs',
			row: `A${i}`,
			column: 'step',
		}))
		await openPage()
		expect(lines()).toHaveLength(6)
	})

	// Codex review: an answer the agent rewrote after it was shown is new
	// again, and the last one shown is not marked seen without it.
	it('puts an answer the agent rewrote back among the new', async () => {
		await openPage()
		link('Договорённость').click()
		await flushPromises()
		expect(banner()!.textContent).toContain('added 1 answer:')
		if (server.doc.blocks[0].rows === 'one')
			server.doc.blocks[0].values = { owner: 'Олег' }
		server.version++
		socket.emit('artifact_updated', {
			course: 'c1',
			artifact: 'handoff_doc',
			source: 'agent',
		})
		await flushPromises()
		expect(banner()!.textContent).toContain('added 2 answers:')
		expect(lines()[0]).toBe('Договорённость, Кто отвечает')
		expect(document.getElementById(OWNER)!.textContent).toContain(
			'new from the agent'
		)
	})

	it('brings the record back when marking seen after the last one fails', async () => {
		seen.mockReturnValue({ ok: false, error: { message: 'Нельзя' } })
		await openPage()
		link('Договорённость').click()
		await flushPromises()
		link('Передачи и сбои → Счёт бухгалтерии').click()
		await flushPromises()
		expect(seen).toHaveBeenCalledTimes(1)
		expect(toast.error).toHaveBeenCalledWith('Нельзя')
		expect(banner()!.textContent).toContain('added 1 answer:')
		expect(lines()).toEqual(['Передачи и сбои → Счёт бухгалтерии, Мера'])
		expect(button('Mark as seen')).toBeTruthy()
	})

	it('keeps the mark of an answer whose refused text shows in place of the agent’s', async () => {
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
		link('Договорённость').click()
		await flushPromises()
		// Not shown: the owner keeps its mark and its line.
		expect(document.getElementById(OWNER)!.textContent).toContain(
			'new from the agent'
		)
		expect(lines()[0]).toBe('Договорённость, Кто отвечает')
		link('Передачи и сбои → Счёт бухгалтерии').click()
		await flushPromises()
		expect(banner()!.textContent).toContain('added 1 answer:')
		expect(seen).not.toHaveBeenCalled()
	})

	// Codex review: a save on its way shows the student's text; refused, it
	// would stay in place of the agent's, which was never shown.
	it('keeps the mark of an answer whose save is on its way', async () => {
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
		link('Договорённость').click()
		await flushPromises()
		link('Передачи и сбои → Счёт бухгалтерии').click()
		await flushPromises()
		// The one left is the one saving: nothing is marked seen.
		expect(banner()!.textContent).toContain('added 1 answer:')
		expect(seen).not.toHaveBeenCalled()
		release()
		await flushPromises()
		expect(document.getElementById(OWNER)!.textContent).toContain(
			'new from the agent'
		)
		expect(seen).not.toHaveBeenCalled()
	})

	it('keeps the mark of the answer open for editing', async () => {
		await openPage()
		answerOf('Кто отвечает')!.click()
		await flushPromises()
		expect(document.querySelector('textarea')).not.toBeNull()
		link('Договорённость').click()
		await flushPromises()
		expect(lines()).toHaveLength(2)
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
		expect(banner()!.textContent).toContain('added 2 answers:')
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
		expect(banner()!.textContent).toContain('added 2 answers:')
		server.readFails = true
		release()
		await flushPromises()
		expect(banner()!.textContent).toContain('added 1 answer:')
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
		expect(banner()!.textContent).toContain('added 2 answers:')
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
		expect(banner()!.textContent).toContain('added 3 answers:')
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

// learning-services#963: the page opens with what the student found out.
describe('«In short»', () => {
	const lead = () =>
		document.querySelector<HTMLElement>('[data-testid="document-lead"]')
	const rows = () => Array.from(lead()!.querySelectorAll('li'))
	const texts = () =>
		rows().map((li) => li.textContent!.replace(/\s+/g, ' ').trim())
	const link = (i: number) => rows()[i].querySelector('a')!

	beforeEach(() => {
		const handoffs = server.doc.blocks[1]
		// A blank row first: added on the page and left.
		if (handoffs.rows === 'many') handoffs.items.unshift({ id: 'A0' })
		server.doc.summary = [
			{ label: 'Кто держит', section: 'deal', column: 'owner' },
			{ label: 'На какой передаче', section: 'handoffs', column: 'step' },
			{ label: 'Что меняем', section: 'handoffs', column: 'fix' },
			{ label: 'Что проверить', section: 'later', column: 'text' },
			{ label: 'Раздела нет', section: 'gone', column: 'text' },
		]
	})

	it('opens the document before its sections, each label with its answer', async () => {
		await openPage()
		const title = document.getElementById(
			lead()!.getAttribute('aria-labelledby')!
		)!
		expect(title.tagName).toBe('H2')
		expect(title.textContent!.trim()).toBe('In short')
		// Said, not implied: Safari drops the role with the markers.
		expect(lead()!.querySelector('ul')!.getAttribute('role')).toBe('list')
		expect(texts()).toEqual([
			'Кто держит: Марина',
			'На какой передаче: Замеры менеджеру',
			'Что меняем: not decided yet',
			'Что проверить: not decided yet',
			'Раздела нет: not decided yet',
		])
		const first = document.querySelector('article section[id]')!
		expect(
			lead()!.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy()
		// An answer the document has no place for leads nowhere.
		expect(
			rows().map((li) => li.querySelector('a')?.getAttribute('href') ?? null)
		).toEqual([
			'#section-deal',
			'#record-handoffs-A1',
			'#record-handoffs-A1',
			'#section-later',
			null,
		])
	})

	it('is not there when the course sets none', async () => {
		server.doc.summary = null
		await openPage()
		expect(lead()).toBeNull()
	})

	it('takes the reader to a decided answer, its card opened, not its field', async () => {
		await openPage()
		const card = document.querySelector<HTMLElement>(
			'#record-handoffs-A1 h3 > button'
		)!
		card.click()
		await flushPromises()
		expect(card.getAttribute('aria-expanded')).toBe('false')
		scrolled = []
		link(1).click()
		await flushPromises()
		const answer = document.getElementById(
			answerBoxId(answerId('handoffs', 'A1', 'step'))
		)!
		expect(card.getAttribute('aria-expanded')).toBe('true')
		expect(scrolled).toEqual([answer])
		expect(document.activeElement).toBe(answer)
		expect(document.querySelector('textarea')).toBeNull()
	})

	// learning-services#975: a list of things not decided says nothing.
	it('is not on the page before any of its answers is given', async () => {
		if (server.doc.blocks[0].rows === 'one')
			server.doc.blocks[0].values.owner = ''
		if (server.doc.blocks[1].rows === 'many') server.doc.blocks[1].items = []
		await openPage()
		expect(document.querySelector('#section-deal')).not.toBeNull()
		expect(lead()).toBeNull()
	})

	it('opens an answer not decided yet where its record is started', async () => {
		await openPage()
		link(2).click()
		await flushPromises()
		const field = document.querySelector('textarea')!
		expect(field.closest('#record-handoffs-A1')).not.toBeNull()
		expect(document.activeElement).toBe(field)
	})

	it('takes the reader to the choice to make while an answer is in conflict', async () => {
		await openPage()
		answerOf('Кто отвечает')!.click()
		await flushPromises()
		const field = document.querySelector('textarea')!
		field.value = 'Олег'
		field.dispatchEvent(new Event('input'))
		if (server.doc.blocks[0].rows === 'one')
			server.doc.blocks[0].values.owner = 'Нина'
		server.version++
		socket.emit('artifact_updated', { course: 'c1', artifact: 'handoff_doc' })
		await flushPromises()
		link(2).focus()
		link(2).click()
		await flushPromises()
		expect(document.querySelectorAll('textarea')).toHaveLength(1)
		expect(document.activeElement).toBe(document.querySelector('textarea'))
	})

	it('takes the reader to the field when the line is of the answer in conflict', async () => {
		if (server.doc.blocks[0].rows === 'one')
			server.doc.blocks[0].values.with = 'С Олегом'
		await openPage()
		answerOf('Кто отвечает')!.click()
		await flushPromises()
		const field = document.querySelector('textarea')!
		field.value = 'Олег'
		field.dispatchEvent(new Event('input'))
		if (server.doc.blocks[0].rows === 'one')
			server.doc.blocks[0].values.owner = ''
		server.version++
		socket.emit('artifact_updated', { course: 'c1', artifact: 'handoff_doc' })
		await flushPromises()
		expect(texts()[0]).toBe('Кто держит: not decided yet')
		link(0).focus()
		link(0).click()
		await flushPromises()
		expect(document.activeElement).toBe(document.querySelector('textarea'))
	})

	it('leads to the heading of a section not started, opening nothing', async () => {
		await openPage()
		scrolled = []
		link(3).click()
		await flushPromises()
		const section = document.getElementById('section-later')!
		expect(scrolled).toEqual([section])
		expect(document.activeElement).toBe(section)
		expect(document.querySelector('textarea')).toBeNull()
		// The next to fill: its question asks, nothing opened.
		expect(section.querySelector('.doc-answer-prompt')).not.toBeNull()
	})

	it('leaves a click with a modifier to the browser', async () => {
		await openPage()
		scrolled = []
		for (const i of [1, 2]) {
			const event = new MouseEvent('click', {
				bubbles: true,
				cancelable: true,
				ctrlKey: true,
			})
			link(i).dispatchEvent(event)
			await flushPromises()
			expect(event.defaultPrevented).toBe(false)
		}
		expect(scrolled).toEqual([])
		expect(document.querySelector('textarea')).toBeNull()
	})

	it('shows the record of a line the search has hidden', async () => {
		if (server.doc.blocks[1].rows === 'many')
			for (let i = 3; i <= 8; i++)
				server.doc.blocks[1].items.push({ id: `A${i}`, step: `Шаг ${i}` })
		await openPage()
		const search = document.querySelector<HTMLInputElement>(
			'input[type="search"]'
		)!
		const type = async (text: string) => {
			search.value = text
			search.dispatchEvent(new Event('input'))
			await flushPromises()
		}
		const card = document.getElementById('record-handoffs-A1')!
		await type('Шаг 7')
		expect(card.hidden).toBe(true)
		link(1).click()
		await flushPromises()
		expect(card.hidden).toBe(false)
		expect(document.activeElement).toBe(
			document.getElementById(answerBoxId(answerId('handoffs', 'A1', 'step')))
		)
		// An address that names a hidden record does the same.
		await type('Шаг 7')
		await router.push('/documents/c1/handoff_doc#record-handoffs-A1')
		await flushPromises()
		expect(card.hidden).toBe(false)
		expect(document.activeElement).toBe(card)
	})

	it('follows the document as the student saves and the agent writes', async () => {
		await openPage()
		link(2).click()
		await flushPromises()
		const field = document.querySelector('textarea')!
		field.value = 'Список замеров'
		field.dispatchEvent(new Event('input'))
		await flushPromises()
		byText('button', 'Save')!.click()
		await flushPromises()
		expect(texts()[2]).toBe('Что меняем: Список замеров')

		if (server.doc.blocks[3].rows === 'one')
			server.doc.blocks[3].values.text = 'Через неделю'
		server.version++
		socket.emit('artifact_updated', { course: 'c1', artifact: 'handoff_doc' })
		await flushPromises()
		expect(texts()[3]).toBe('Что проверить: Через неделю')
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
