import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	defineComponent,
	effectScope,
	h,
	ref,
	shallowRef,
	watch,
	type EffectScope,
} from 'vue'
import {
	flushPromises,
	mount,
	RouterLinkStub,
	type DOMWrapper,
	type VueWrapper,
} from '@vue/test-utils'
import type {
	DocBlock,
	DocColumn,
	DocumentData,
	ManyBlock,
	OneBlock,
} from '@/utils/documentTable'
import { ONE_RECORD, recordAnchor, recordsOf } from '@/utils/documentView'
import {
	answerBoxId,
	answerFieldId,
	answerId,
	useAnswerEditor,
	type AnswerApi,
	type AnswerEditor,
} from '@/composables/useAnswerEditor'
import DocAnswer from '@/components/Documents/DocAnswer.vue'
import DocRecord from '@/components/Documents/DocRecord.vue'
import DocSection, {
	type SectionRemoved,
} from '@/components/Documents/DocSection.vue'
import DocOutline, {
	DOC_OUTLINE_PANEL_ID,
} from '@/components/Documents/DocOutline.vue'
import { useContentsDrawer } from '@/composables/useDocumentContents'
import { askRequest, type DocumentPlace } from '@/utils/agentRequest'

const { toast, screen } = vi.hoisted(() => ({
	toast: { success: vi.fn(), error: vi.fn() },
	screen: { width: 1280 },
}))

vi.mock('frappe-ui', () => ({ toast }))

vi.mock('@/utils/composables', async () => {
	const { computed, reactive } = await import('vue')
	// Reactive, as the real one is: the window widens under a mounted page.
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

// learning-services#920: the course document read whole, each answer edited
// in place on click (design §1, §2, §3). The components run on a real
// `useAnswerEditor`; only the document api under it is faked.

const __ = (message: string) => {
	if (!/{\d+}/.test(message)) return message
	return {
		format: (...args: unknown[]) =>
			message.replace(/{(\d+)}/g, (match, n) =>
				args[Number(n)] === undefined ? match : String(args[Number(n)])
			),
	}
}

const deal = (values: OneBlock['values']): OneBlock => ({
	key: 'deal',
	title: 'Договорённость',
	lesson: 'L4',
	rows: 'one',
	columns: [
		{ key: 'owner', title: 'Кто отвечает', required: true },
		{ key: 'kind', title: 'Вид сбоя', required: false },
		{ key: 'cause', title: 'Причина', required: { if_column: 'kind' } },
	],
	values,
})

const read = (values: OneBlock['values']): DocumentData => ({
	course: 'c',
	artifact: 'a',
	title: 'Документ',
	blocks: [deal({ ...values })],
})

const OWNER = answerId('deal', ONE_RECORD, 'owner')
const CAUSE = answerId('deal', ONE_RECORD, 'cause')
const KEY: Record<string, string> = { [OWNER]: 'owner', [CAUSE]: 'cause' }
const LABEL: Record<string, string> = {
	[OWNER]: 'Кто отвечает',
	[CAUSE]: 'Причина',
}
const START = { owner: 'Марина\nи Олег', kind: 'Сбой', cause: '' }

type Write = Awaited<ReturnType<AnswerApi['setField']>>
const taken = {
	blocks_total: 1,
	blocks_filled: 0,
	created: [],
	empty_cells: [],
} as unknown as NonNullable<Write>

let scope: EffectScope
let api: {
	document: ReturnType<typeof ref<DocumentData | null>>
	showsOpened: ReturnType<typeof ref<boolean>>
	setField: ReturnType<typeof vi.fn>
	setCell: ReturnType<typeof vi.fn>
	reread: ReturnType<typeof vi.fn>
	addRow: ReturnType<typeof vi.fn>
	deleteRow: ReturnType<typeof vi.fn>
	reads: ReturnType<typeof ref<number>>
}
let editor: AnswerEditor
const mounted: VueWrapper[] = []

/**
 * As `useDocument`'s deletion: its read back, done before it resolves, no
 * longer has the row — so the record leaves the page before the deletion's
 * answer comes.
 */
function withoutRow(key: string, id: string) {
	const doc = api.document.value!
	api.reads.value!++
	api.document.value = {
		...doc,
		blocks: doc.blocks.map((b) =>
			b.key === key && b.rows === 'many'
				? { ...b, items: b.items.filter((r) => r.id !== id) }
				: b
		),
	}
	return taken
}

let rowsAdded = 0

/**
 * As `useDocument`'s `addRow`: the read back, done before it resolves, has
 * the new row, under an id the server gave it.
 */
function withRow(key: string, values: Record<string, string>) {
	const id = `N${++rowsAdded}`
	const doc = api.document.value!
	api.reads.value!++
	api.document.value = {
		...doc,
		blocks: doc.blocks.map((b) =>
			b.key === key && b.rows === 'many'
				? { ...b, items: [...b.items, { id, ...values }] }
				: b
		),
	}
	return id
}

/** As `useDocument`'s `setCell`: the row shows the text at once. */
function optimisticCells(answer: () => Write | Promise<Write> = () => taken) {
	api.setCell.mockImplementation(
		(key: string, row: { id: string }, column: string, text: string) => {
			const block = api.document.value!.blocks.find(
				(b) => b.key === key
			) as ManyBlock
			block.items.find((r) => r.id === row.id)![column] = text
			return Promise.resolve(answer())
		}
	)
}

/** Every element focused from now on, in order. */
function focusSpy(onFocus: (el: HTMLElement) => void = () => {}) {
	const focused: HTMLElement[] = []
	const focus = HTMLElement.prototype.focus
	vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (
		this: HTMLElement,
		options?: FocusOptions
	) {
		focused.push(this)
		onFocus(this)
		return focus.call(this, options)
	})
	return focused
}

beforeEach(() => {
	vi.stubGlobal('__', __)
	// jsdom's `hasFocus` is false while the focus moves between elements; a
	// browser's stays true until the window itself loses the focus.
	vi.spyOn(document, 'hasFocus').mockReturnValue(true)
	scope = effectScope()
	api = {
		document: ref<DocumentData | null>(read(START)),
		showsOpened: ref(true),
		setField: vi.fn(async () => taken),
		setCell: vi.fn(async () => taken),
		// The read before a write: the document as it is.
		reread: vi.fn(async () => {}),
		addRow: vi.fn(async (key: string, values: Record<string, string>) =>
			withRow(key, values)
		),
		deleteRow: vi.fn(async (key: string, id: string) => withoutRow(key, id)),
		reads: ref(0),
	}
	screen.width = 1280
	rowsAdded = 0
	editor = scope.run(() => useAnswerEditor(api as unknown as AnswerApi))!
})

afterEach(() => {
	for (const view of mounted.splice(0)) view.unmount()
	scope.stop()
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
	toast.success.mockReset()
	toast.error.mockReset()
	document.body.innerHTML = ''
})

const stored = (id: string) =>
	String((api.document.value!.blocks[0] as OneBlock).values[KEY[id]] ?? '')

const agentWrites = (values: Partial<OneBlock['values']>) => {
	api.document.value = read({
		...(api.document.value!.blocks[0] as OneBlock).values,
		...values,
	})
}

/**
 * The answer as the page renders it: its value is what the document holds
 * now, so a read after a write or the agent's change shows on it.
 */
function answer(
	props: Partial<{
		id: string
		required: boolean
		condition: string | null
		empty: 'ask' | 'name' | 'hidden'
		skippable: boolean
		isNew: boolean
		label: string
		question: string
	}> = {}
) {
	const id = props.id ?? OWNER
	const discarded = vi.fn()
	const Host = defineComponent({
		setup: () => () =>
			h(DocAnswer, {
				id,
				label: LABEL[id],
				question: LABEL[id],
				required: true,
				condition: null,
				empty: 'hidden',
				isNew: false,
				editor,
				...props,
				value: stored(id),
				onDiscarded: discarded,
			}),
	})
	const view = mount(Host, {
		attachTo: document.body,
		global: { mocks: { __ } },
	})
	mounted.push(view)
	return { view, discarded }
}

const labelOf = (view: VueWrapper, id = OWNER) =>
	view.findAll('p').find((p) => p.text() === LABEL[id])!

const ids = (control: DOMWrapper<Element>, attribute: string) =>
	control.attributes(attribute)?.split(' ') ?? []

/** The answer itself: the one button of its box that reads it. */
function answerButton(view: VueWrapper, id = OWNER) {
	const found = view.find(`[id="${answerBoxId(id)}"] button.doc-answer`)
	if (!found.exists()) throw new Error('no answer button')
	return found
}

/** What an answer reads, past the label that starts its paragraph. */
function answerText(view: VueWrapper, id = OWNER) {
	const button = answerButton(view, id)
	const head = button.find('.doc-answer-runin')
	const text = button.get('.whitespace-pre-line').text()
	return head.exists() ? text.slice(head.text().length).trim() : text
}

function button(
	scope: { findAll(selector: string): DOMWrapper<Element>[] },
	name: string
) {
	const found = scope.findAll('button').find((b) => b.text() === name)
	if (!found) throw new Error(`no button «${name}»`)
	return found
}

const field = (view: VueWrapper) =>
	view.get('textarea').element as HTMLTextAreaElement

/** Dispatched by hand, so the test sees whether it was cancelled. */
async function key(target: Element, init: KeyboardEventInit) {
	const event = new KeyboardEvent('keydown', {
		bubbles: true,
		cancelable: true,
		...init,
	})
	target.dispatchEvent(event)
	await flushPromises()
	return event
}

/** A mousedown on the control, and whether it was kept from moving focus. */
function pressKeepsFocus(control: DOMWrapper<Element>) {
	const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
	control.element.dispatchEvent(press)
	return press.defaultPrevented
}

async function openAnswer(view: VueWrapper, id = OWNER) {
	await answerButton(view, id).trigger('click')
	await flushPromises()
}

/** A write that waits for the test; it shows at once, as `useDocument`'s. */
function pendingWrites(...answers: Write[]) {
	const lands: (() => void)[] = []
	api.setField.mockImplementation(
		(_block: string, column: string, text: string) => {
			const before = stored(column === 'owner' ? OWNER : CAUSE)
			agentWrites({ [column]: text })
			const answer = answers.length ? (answers.shift() as Write) : taken
			return new Promise<Write>((resolve) =>
				lands.push(() => {
					if (answer === null) agentWrites({ [column]: before })
					resolve(answer)
				})
			)
		}
	)
	return async () => {
		lands.shift()?.()
		await flushPromises()
	}
}

/**
 * A browser fires `focusout` when the focused element leaves the page;
 * jsdom does not. This makes it.
 */
function blurOnRemoval() {
	const remove = Node.prototype.removeChild
	vi.spyOn(Node.prototype, 'removeChild').mockImplementation(function (
		this: Node,
		child
	) {
		const focused = document.activeElement
		if (focused instanceof HTMLElement && child.contains(focused))
			focused.blur()
		return remove.call(this, child) as never
	})
}

describe('DocAnswer', () => {
	it('reads as one button, its label starting the paragraph', () => {
		const { view } = answer()
		const button = answerButton(view)
		// A sheet, not a form: no label over the text, no pencil beside it.
		expect(view.find('p').exists()).toBe(false)
		expect(view.findAll('button')).toHaveLength(1)
		expect(button.find('[class*="lucide-pencil"]').exists()).toBe(false)
		expect(button.get('.doc-answer-runin').text()).toBe('Кто отвечает.')
		const text = button.get('.whitespace-pre-line')
		expect(text.text()).toBe('Кто отвечает. Марина\nи Олег')
		// Named by its text, the label in it; described by what it does.
		const description = ids(button, 'aria-describedby').map((id) =>
			view.get(`#${id}`)
		)
		expect(description.map((d) => d.text())).toEqual(['Change'])
		expect(description[0].classes()).toContain('sr-only')
	})

	it('opens from anywhere on its button, the label too', async () => {
		const { view } = answer()
		await answerButton(view).get('.doc-answer-runin').trigger('click')
		await flushPromises()
		expect(editor.editing.value).toBe(OWNER)
	})

	it('starts with its short label, and opens under the question in full', async () => {
		const label = 'Кто отвечает'
		const question = 'Кто отвечает: имя и роль того, кто держит договорённость'
		const { view } = answer({ label, question })
		expect(answerButton(view).get('.doc-answer-runin').text()).toBe(
			`${label}.`
		)
		expect(view.text()).not.toContain(question)
		await openAnswer(view)
		// One line over the field, the question: the label is not repeated.
		expect(view.get('p').text()).toBe(question)
		expect(view.text()).not.toContain(`${label}.`)
		const named = field(view).getAttribute('aria-labelledby')!
		expect(document.getElementById(named)?.textContent?.trim()).toBe(question)
		// Closed, it goes back to its label.
		await key(field(view), { key: 'Escape' })
		expect(view.find('p').exists()).toBe(false)
		expect(answerButton(view).get('.doc-answer-runin').text()).toBe(
			`${label}.`
		)
	})

	it('describes an answer new from the agent by its label too', () => {
		const { view } = answer({ isNew: true })
		const badge = view
			.findAll('span')
			.find((s) => s.text() === 'new from the agent')!
		expect(
			answerButton(view).attributes('aria-describedby')!.split(' ')
		).toContain(badge.attributes('id'))
	})

	it('opens the field on click, with the answer in it and the focus', async () => {
		const { view } = answer()
		await openAnswer(view)
		expect(editor.editing.value).toBe(OWNER)
		expect(field(view).value).toBe('Марина\nи Олег')
		expect(document.activeElement).toBe(field(view))
		expect(view.text()).toContain(
			'Saved when you leave the field · Ctrl+Enter to save'
		)
	})

	it('caps the field at the length the server takes, marking it required', async () => {
		const { view } = answer()
		await openAnswer(view)
		expect(view.get('textarea').attributes('maxlength')).toBe('4000')
		expect(view.get('textarea').attributes('aria-required')).toBe('true')
	})

	it('takes the focus when it mounts already open', async () => {
		// A section started by hand mounts with its answer open.
		editor.open(OWNER)
		const { view } = answer()
		await flushPromises()
		expect(document.activeElement).toBe(field(view))
	})

	it('does not take the focus from another field as it mounts open', async () => {
		const other = document.createElement('textarea')
		document.body.appendChild(other)
		other.focus()
		editor.open(OWNER)
		answer()
		await flushPromises()
		expect(document.activeElement).toBe(other)
	})

	it('discards on Esc, handing the page the undo when the text changed', async () => {
		const { view, discarded } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		const esc = await key(field(view), { key: 'Escape' })
		expect(esc.defaultPrevented).toBe(true)
		expect(editor.editing.value).toBeNull()
		expect(api.setField).not.toHaveBeenCalled()
		// The focus goes back to the answer, not to the top of the page.
		expect(document.activeElement).toBe(answerButton(view).element)
		const [[handle]] = discarded.mock.calls as [[{ undo: () => boolean }]]
		expect(handle.undo()).toBe(true)
		await flushPromises()
		expect(field(view).value).toBe('Олег')
	})

	it('discards an untouched answer with nothing to undo', async () => {
		const { view, discarded } = answer()
		await openAnswer(view)
		await key(field(view), { key: 'Escape' })
		expect(editor.editing.value).toBeNull()
		expect(discarded).not.toHaveBeenCalled()
	})

	it('takes Esc and Ctrl+Enter from the field’s buttons too', async () => {
		const { view, discarded } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		const discard = button(view, 'Discard')
		;(discard.element as HTMLElement).focus()
		await key(discard.element, { key: 'Escape' })
		expect(editor.editing.value).toBeNull()
		expect(discarded).toHaveBeenCalledTimes(1)

		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		const save = button(view, 'Save')
		;(save.element as HTMLElement).focus()
		await key(save.element, { key: 'Enter', ctrlKey: true })
		expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
	})

	it('saves on Ctrl+Enter and on Cmd+Enter', async () => {
		const { view } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		await key(field(view), { key: 'Enter', ctrlKey: true })
		expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
		expect(document.activeElement).toBe(answerButton(view).element)

		await openAnswer(view)
		await view.get('textarea').setValue('Олег и Марина')
		await key(field(view), { key: 'Enter', metaKey: true })
		expect(api.setField).toHaveBeenLastCalledWith(
			'deal',
			'owner',
			'Олег и Марина'
		)
	})

	it('keeps a plain Enter as a line break', async () => {
		const { view } = answer()
		await openAnswer(view)
		const enter = await key(field(view), { key: 'Enter' })
		expect(enter.defaultPrevented).toBe(false)
		expect(editor.editing.value).toBe(OWNER)
	})

	it('leaves Esc and Ctrl+Enter to an input method mid-word', async () => {
		const { view, discarded } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		// Esc closes the candidate list there; the draft is not given up.
		await key(field(view), { key: 'Escape', isComposing: true })
		await key(field(view), { key: 'Enter', ctrlKey: true, isComposing: true })
		// Safari ends the word with a keydown not marked composing, code 229.
		await key(field(view), { key: 'Escape', keyCode: 229 })
		await key(field(view), { key: 'Enter', ctrlKey: true, keyCode: 229 })
		expect(editor.editing.value).toBe(OWNER)
		expect(discarded).not.toHaveBeenCalled()
		expect(api.setField).not.toHaveBeenCalled()
	})

	it('saves when the focus leaves the field, and not for its own buttons', async () => {
		const { view } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		await view
			.get('textarea')
			.trigger('focusout', { relatedTarget: button(view, 'Discard').element })
		expect(editor.editing.value).toBe(OWNER)
		expect(api.setField).not.toHaveBeenCalled()

		await view.get('textarea').trigger('focusout', { relatedTarget: null })
		await flushPromises()
		expect(editor.editing.value).toBeNull()
		expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
	})

	it('stays open when the student switches to another window', async () => {
		const { view } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		vi.mocked(document.hasFocus).mockReturnValue(false)
		await view.get('textarea').trigger('focusout', { relatedTarget: null })
		await flushPromises()
		expect(editor.editing.value).toBe(OWNER)
		expect(api.setField).not.toHaveBeenCalled()
	})

	it('leaves the focus where the student went after saving on leave', async () => {
		const { view } = answer()
		const elsewhere = document.createElement('button')
		document.body.appendChild(elsewhere)
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		elsewhere.focus()
		await flushPromises()
		expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
		expect(document.activeElement).toBe(elsewhere)
	})

	it('does not save another answer on a late focusout of a closed field', async () => {
		blurOnRemoval()
		const { view: owner } = answer()
		const { view: cause } = answer({
			id: CAUSE,
			condition: 'Вид сбоя',
			empty: 'ask',
		})
		await openAnswer(owner)
		await openAnswer(cause, CAUSE)
		expect(editor.editing.value).toBe(CAUSE)
		await cause.get('textarea').setValue('Нет чек-листа')
		expect(editor.editing.value).toBe(CAUSE)
		expect(api.setField).not.toHaveBeenCalled()
	})

	it('keeps the focus in an answer opened above the one that closes', async () => {
		blurOnRemoval()
		// Above on the page: its watchers run before the closing answer's.
		const { view: cause } = answer({ id: CAUSE, empty: 'ask' })
		const { view: owner } = answer()
		await openAnswer(owner)
		expect(document.activeElement).toBe(field(owner))
		// The page opens it: an undo, a link from the gaps panel.
		editor.open(CAUSE)
		await flushPromises()
		expect(editor.editing.value).toBe(CAUSE)
		expect(document.activeElement).toBe(field(cause))
	})

	describe('a press of the mouse outside the field', () => {
		// A mousedown blurs the field before the mouseup: saved at once, the
		// field would close and the page move up under the pointer, and the
		// click would land on whatever came under it — or on nothing.
		const press = (target: Element) =>
			target.dispatchEvent(
				new MouseEvent('pointerdown', { bubbles: true, button: 0 })
			)
		const release = (target: Element) =>
			target.dispatchEvent(
				new MouseEvent('pointerup', { bubbles: true, button: 0 })
			)
		const clickOn = (target: Element) =>
			target.dispatchEvent(new MouseEvent('click', { bubbles: true }))

		function twoAnswers() {
			const { view: owner } = answer()
			const { view: cause } = answer({
				id: CAUSE,
				condition: 'Вид сбоя',
				empty: 'ask',
			})
			return { owner, cause }
		}

		it('keeps the field open until the click, then saves it and the click lands', async () => {
			const { owner, cause } = twoAnswers()
			await openAnswer(owner)
			await owner.get('textarea').setValue('Олег')
			const target = answerButton(cause, CAUSE).element as HTMLElement
			press(target)
			target.focus()
			await flushPromises()
			// Pressed: the field stays as it was, the target where it was.
			expect(editor.editing.value).toBe(OWNER)
			expect(owner.find('textarea').exists()).toBe(true)
			expect(api.setField).not.toHaveBeenCalled()
			release(target)
			clickOn(target)
			await flushPromises()
			// Saved once, before the click opened the other answer.
			expect(api.setField).toHaveBeenCalledTimes(1)
			expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
			expect(editor.editing.value).toBe(CAUSE)
		})

		it('saves after the release when no click follows', async () => {
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
			try {
				const { view } = answer()
				const elsewhere = document.createElement('p')
				document.body.appendChild(elsewhere)
				await openAnswer(view)
				await view.get('textarea').setValue('Олег')
				press(elsewhere)
				;(document.activeElement as HTMLElement).blur()
				await flushPromises()
				expect(api.setField).not.toHaveBeenCalled()
				// A drag that ends elsewhere: a release, no click.
				release(document.body)
				expect(api.setField).not.toHaveBeenCalled()
				await vi.advanceTimersByTimeAsync(0)
				expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
				expect(editor.editing.value).toBeNull()
			} finally {
				vi.useRealTimers()
			}
		})

		it('does not save when the press comes back into the field', async () => {
			const { view } = answer()
			const elsewhere = document.createElement('button')
			document.body.appendChild(elsewhere)
			await openAnswer(view)
			await view.get('textarea').setValue('Олег')
			press(elsewhere)
			elsewhere.focus()
			field(view).focus()
			release(elsewhere)
			clickOn(elsewhere)
			await flushPromises()
			expect(api.setField).not.toHaveBeenCalled()
			expect(editor.editing.value).toBe(OWNER)
		})

		it('still saves at once when the focus leaves by key', async () => {
			const { view } = answer()
			const elsewhere = document.createElement('button')
			document.body.appendChild(elsewhere)
			// A press and its click done before: no press is held now.
			press(elsewhere)
			release(elsewhere)
			clickOn(elsewhere)
			await openAnswer(view)
			await view.get('textarea').setValue('Олег')
			elsewhere.focus()
			await flushPromises()
			expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
			expect(editor.editing.value).toBeNull()
		})

		it('a finger lifted while the mouse is held does not end the press', async () => {
			const { view } = answer()
			const elsewhere = document.createElement('button')
			document.body.appendChild(elsewhere)
			const event = (type: string, pointerId: number) => {
				const e = new MouseEvent(type, { bubbles: true, button: 0 })
				Object.defineProperty(e, 'pointerId', { value: pointerId })
				return e
			}
			await openAnswer(view)
			await view.get('textarea').setValue('Олег')
			elsewhere.dispatchEvent(event('pointerdown', 1))
			elsewhere.focus()
			elsewhere.dispatchEvent(event('pointercancel', 2))
			// A tap while the mouse is held: its own press, release and click.
			elsewhere.dispatchEvent(event('pointerdown', 2))
			elsewhere.dispatchEvent(event('pointerup', 2))
			elsewhere.dispatchEvent(event('click', 2))
			await new Promise((resolve) => setTimeout(resolve, 0))
			await flushPromises()
			expect(api.setField).not.toHaveBeenCalled()
			elsewhere.dispatchEvent(event('pointerup', 1))
			elsewhere.dispatchEvent(event('click', 1))
			await flushPromises()
			expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
		})

		it('saves once the window is back when it lost the focus mid-press', async () => {
			const { view } = answer()
			const elsewhere = document.createElement('button')
			document.body.appendChild(elsewhere)
			await openAnswer(view)
			await view.get('textarea').setValue('Олег')
			press(elsewhere)
			elsewhere.focus()
			// Another window takes the focus before the release.
			vi.mocked(document.hasFocus).mockReturnValue(false)
			window.dispatchEvent(new FocusEvent('blur'))
			await new Promise((resolve) => setTimeout(resolve, 0))
			await flushPromises()
			expect(api.setField).not.toHaveBeenCalled()
			expect(editor.editing.value).toBe(OWNER)
			vi.mocked(document.hasFocus).mockReturnValue(true)
			window.dispatchEvent(new FocusEvent('focus'))
			await new Promise((resolve) => setTimeout(resolve, 0))
			await flushPromises()
			expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
		})

		it('a right-button press does not hold the save', async () => {
			const { view } = answer()
			const elsewhere = document.createElement('button')
			document.body.appendChild(elsewhere)
			await openAnswer(view)
			await view.get('textarea').setValue('Олег')
			elsewhere.dispatchEvent(
				new MouseEvent('pointerdown', { bubbles: true, button: 2 })
			)
			elsewhere.focus()
			await flushPromises()
			expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
		})
	})

	it('discards on «Discard» without the field saving first', async () => {
		const { view, discarded } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		const discard = button(view, 'Discard')
		// The mousedown would move the focus out of the field and save it.
		expect(pressKeepsFocus(discard)).toBe(true)
		await discard.trigger('click')
		await flushPromises()
		expect(api.setField).not.toHaveBeenCalled()
		expect(editor.editing.value).toBeNull()
		expect(discarded).toHaveBeenCalledTimes(1)
	})

	it('saves on «Save»', async () => {
		const { view } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		const save = button(view, 'Save')
		expect(pressKeepsFocus(save)).toBe(true)
		await save.trigger('click')
		await flushPromises()
		expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
	})

	it('shows the write in flight and does not reopen meanwhile', async () => {
		const land = pendingWrites(taken)
		const { view } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		await key(field(view), { key: 'Enter', ctrlKey: true })
		const shown = answerButton(view)
		expect(shown.attributes('aria-disabled')).toBe('true')
		expect(shown.text()).toContain('Saving…')
		await shown.trigger('click')
		expect(editor.editing.value).toBeNull()
		expect(view.find('textarea').exists()).toBe(false)

		await land()
		expect(answerButton(view).attributes('aria-disabled')).toBeUndefined()
		expect(view.text()).not.toContain('Saving…')
	})

	it('shows a cleared answer in flight, even with empty answers hidden', async () => {
		const land = pendingWrites(taken)
		const { view } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('')
		await key(field(view), { key: 'Enter', ctrlKey: true })
		const shown = answerButton(view)
		expect(shown.text()).toContain('Saving…')
		expect(shown.text()).not.toContain('Add an answer')
		expect(shown.attributes('aria-disabled')).toBe('true')
		await land()
		expect(view.find('button').exists()).toBe(false)
	})

	it('offers both versions when the agent wrote meanwhile, and blur does not save', async () => {
		const { view } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		agentWrites({ owner: 'Анна' })
		await flushPromises()
		const alert = view.get('[role="alert"]')
		expect(alert.text()).toContain(
			'While you were writing, the agent changed this answer'
		)
		expect(alert.text()).toContain('Анна')
		expect(alert.findAll('button').map((b) => b.text())).toEqual([
			"Take the agent's version",
			'Keep mine',
		])

		await view.get('textarea').trigger('focusout', { relatedTarget: null })
		await flushPromises()
		expect(api.setField).not.toHaveBeenCalled()
		expect(editor.editing.value).toBe(OWNER)

		const keep = button(alert, 'Keep mine')
		expect(pressKeepsFocus(keep)).toBe(true)
		await keep.trigger('click')
		await flushPromises()
		expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
		expect(editor.editing.value).toBeNull()
	})

	it('leaves the focus on an answer in flight while another is in conflict', async () => {
		const land = pendingWrites(taken)
		const owner = answer()
		const cause = answer({ id: CAUSE, empty: 'ask' })
		await openAnswer(owner.view)
		await owner.view.get('textarea').setValue('Олег')
		await key(field(owner.view), { key: 'Enter', ctrlKey: true })
		await openAnswer(cause.view, CAUSE)
		await cause.view.get('textarea').setValue('Сбой поставки')
		agentWrites({ cause: 'Агент' })
		await flushPromises()
		expect(editor.conflict.value).toBe('Агент')
		const inFlight = answerButton(owner.view)
		;(inFlight.element as HTMLElement).focus()
		await inFlight.trigger('click')
		await flushPromises()
		// Marked disabled, it does nothing — the focus included.
		expect(document.activeElement).toBe(inFlight.element)
		await land()
	})

	it('marks an answer left «to clarify», named so to a screen reader', () => {
		agentWrites({ owner: 'уточнить у Анны' })
		const { view } = answer()
		const control = answerButton(view)
		expect(control.classes()).toContain('is-clarify')
		const chip = view.findAll('span').find((s) => s.text() === 'to clarify')!
		expect(chip).toBeDefined()
		expect(ids(control, 'aria-describedby')).toContain(chip.attributes('id'))
		// Still an answer: the server counts it filled, and so does the page.
		expect(control.text()).toContain('уточнить у Анны')
	})

	it('marks nothing on an answer that only starts like the word', () => {
		agentWrites({ owner: 'Уточнитель Анна' })
		const { view } = answer()
		expect(answerButton(view).classes()).not.toContain('is-clarify')
		expect(view.text()).not.toContain('to clarify')
	})

	it('takes a click on another answer to the one in conflict', async () => {
		const owner = answer()
		const cause = answer({ id: CAUSE, empty: 'ask' })
		await openAnswer(cause.view, CAUSE)
		await cause.view.get('textarea').setValue('Сбой поставки')
		agentWrites({ cause: 'Агент' })
		await flushPromises()
		expect(editor.conflict.value).toBe('Агент')
		// A click focuses what it lands on first.
		const other = answerButton(owner.view)
		;(other.element as HTMLElement).focus()
		await other.trigger('click')
		await flushPromises()
		expect(editor.editing.value).toBe(CAUSE)
		expect(document.activeElement).toBe(
			document.getElementById(answerFieldId(CAUSE))
		)
	})

	it('keeps the focus in the field when its buttons change under it', async () => {
		blurOnRemoval()
		const { view } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		;(button(view, 'Save').element as HTMLElement).focus()
		agentWrites({ owner: 'Анна' })
		await flushPromises()
		expect(document.activeElement).toBe(field(view))

		// The agent puts the text back: the choice goes, and with it «Keep mine».
		;(button(view, 'Keep mine').element as HTMLElement).focus()
		agentWrites({ owner: 'Марина\nи Олег' })
		await flushPromises()
		expect(editor.editing.value).toBe(OWNER)
		expect(api.setField).not.toHaveBeenCalled()
		expect(document.activeElement).toBe(field(view))
	})

	it('leaves the focus out when the student left the field in conflict', async () => {
		blurOnRemoval()
		const { view } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		agentWrites({ owner: 'Анна' })
		await flushPromises()
		// A click on the page around: the field stays open with the choice.
		field(view).blur()
		await flushPromises()
		expect(editor.editing.value).toBe(OWNER)
		agentWrites({ owner: 'Марина\nи Олег' })
		await flushPromises()
		expect(document.activeElement).toBe(document.body)
	})

	it('gives the focus back after «Try again» while another answer is open', async () => {
		const land = pendingWrites(null, taken)
		const { view: cause } = answer({ id: CAUSE, empty: 'ask' })
		const { view: owner } = answer()
		await openAnswer(owner)
		await owner.get('textarea').setValue('Олег')
		await key(field(owner), { key: 'Enter', ctrlKey: true })
		await land()
		await openAnswer(cause, CAUSE)
		await cause.get('textarea').setValue('Нет чек-листа')
		agentWrites({ cause: 'Агент' })
		await flushPromises()
		// «Причина» stays open in conflict while «Try again» goes.
		const again = button(owner, 'Try again')
		;(again.element as HTMLElement).focus()
		await again.trigger('click')
		await flushPromises()
		expect(editor.editing.value).toBe(CAUSE)
		expect(document.activeElement).toBe(answerButton(owner).element)
	})

	it('closes on leave after a choice that came and went in one update', async () => {
		blurOnRemoval()
		const { view } = answer()
		// Mounted after the answer, it puts the agent's text in the draft in
		// the same update that brought it: the choice is there for an instant.
		const echo = mount(
			defineComponent({
				setup() {
					watch(
						() => api.document.value,
						() => {
							if (editor.editing.value) editor.draft.value = stored(OWNER)
						}
					)
					return () => h('i')
				},
			}),
			{ attachTo: document.body }
		)
		mounted.push(echo)
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		agentWrites({ owner: 'Анна' })
		await flushPromises()
		expect(editor.conflict.value).toBeNull()
		// Leaving closes the field: the draft is what the document holds.
		await view.get('textarea').trigger('focusout', { relatedTarget: null })
		await flushPromises()
		expect(editor.editing.value).toBeNull()
		expect(api.setField).not.toHaveBeenCalled()
	})

	it('takes the agent version without writing', async () => {
		const { view } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		agentWrites({ owner: 'Анна' })
		await flushPromises()
		await button(view, "Take the agent's version").trigger('click')
		await flushPromises()
		expect(api.setField).not.toHaveBeenCalled()
		expect(editor.editing.value).toBeNull()
		expect(answerText(view)).toBe('Анна')
	})

	it('keeps a refused text in place with «Try again»', async () => {
		const land = pendingWrites(null, taken)
		const retry = vi.spyOn(editor, 'retry')
		const { view } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		await key(field(view), { key: 'Enter', ctrlKey: true })
		await land()
		const alert = view.get('[role="alert"]')
		expect(alert.text()).toContain('Not saved. Your text is still here.')
		// The student's text, not the server's.
		expect(answerText(view)).toBe('Олег')

		const again = button(alert, 'Try again')
		;(again.element as HTMLElement).focus()
		await again.trigger('click')
		await flushPromises()
		expect(retry).toHaveBeenCalledWith(OWNER)
		// The alert goes while the write is in flight, and the focus with it
		// to the answer, not to the top of the page.
		expect(view.find('[role="alert"]').exists()).toBe(false)
		expect(document.activeElement).toBe(answerButton(view).element)
		await land()
		expect(api.setField).toHaveBeenCalledTimes(2)
		expect(view.find('[role="alert"]').exists()).toBe(false)
		expect(answerText(view)).toBe('Олег')
	})

	it('tells a second refusal anew', async () => {
		const land = pendingWrites(null, null)
		const { view } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		await key(field(view), { key: 'Enter', ctrlKey: true })
		await land()
		const first = view.get('[role="alert"]').element
		;(button(view, 'Try again').element as HTMLElement).focus()
		await button(view, 'Try again').trigger('click')
		await flushPromises()
		await land()
		const second = view.get('[role="alert"]').element
		// A new alert, so a screen reader says it again.
		expect(second).not.toBe(first)
		expect(document.activeElement).toBe(answerButton(view).element)
	})

	it('opens a refused text in conflict when the agent changed the answer since', async () => {
		api.setField.mockResolvedValueOnce(null)
		const { view } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		await key(field(view), { key: 'Enter', ctrlKey: true })
		agentWrites({ owner: 'Анна' })
		await flushPromises()
		const again = button(view.get('[role="alert"]'), 'Try again')
		;(again.element as HTMLElement).focus()
		await again.trigger('click')
		await flushPromises()
		expect(api.setField).toHaveBeenCalledTimes(1)
		expect(editor.editing.value).toBe(OWNER)
		expect(field(view).value).toBe('Олег')
		expect(view.get('[role="alert"]').text()).toContain('Анна')
		expect(document.activeElement).toBe(field(view))
	})

	it('keeps the focus on the answer when the agent empties or fills it', async () => {
		const { view } = answer({ empty: 'ask' })
		;(answerButton(view).element as HTMLElement).focus()
		agentWrites({ owner: '' })
		await flushPromises()
		expect(answerButton(view).classes()).toContain('doc-answer-prompt')
		expect(document.activeElement).toBe(answerButton(view).element)
		agentWrites({ owner: 'Анна' })
		await flushPromises()
		expect(document.activeElement).toBe(answerButton(view).element)

		// Elsewhere, it stays there.
		const elsewhere = document.createElement('button')
		document.body.appendChild(elsewhere)
		elsewhere.focus()
		agentWrites({ owner: '' })
		await flushPromises()
		expect(document.activeElement).toBe(elsewhere)
	})

	it('shows nothing for an empty answer unless asked', () => {
		const { view } = answer({ id: CAUSE })
		expect(view.find('button').exists()).toBe(false)
		expect(view.find('p').exists()).toBe(false)
	})

	it('asks its question while empty, the label first', async () => {
		const label = 'Кто отвечает'
		const question = 'Кто отвечает: имя и роль того, кто держит договорённость'
		const { view } = answer({ id: CAUSE, empty: 'ask', label, question })
		const empty = answerButton(view, CAUSE)
		// Named by what it shows (WCAG 2.5.3): the label, then the question.
		expect(empty.attributes('aria-label')).toBeUndefined()
		expect(empty.attributes('title')).toBeUndefined()
		expect(empty.get('.doc-answer-runin').text()).toBe(`${label}.`)
		expect(empty.get('.doc-answer-question').text()).toBe(
			'Имя и роль того, кто держит договорённость'
		)
		// Required, it says so to a screen reader only.
		const [note] = ids(empty, 'aria-describedby')
		expect(view.get(`#${note}`).text()).toBe('required')
		expect(view.get(`#${note}`).classes()).toContain('sr-only')
		await openAnswer(view, CAUSE)
		expect(editor.editing.value).toBe(CAUSE)
		expect(document.activeElement).toBe(field(view))
	})

	it('asks a question with nothing past its label as a question whole', () => {
		const { view } = answer({ id: CAUSE, empty: 'ask' })
		const empty = answerButton(view, CAUSE)
		expect(empty.find('.doc-answer-runin').exists()).toBe(false)
		expect(empty.get('.doc-answer-question').text()).toBe('Причина')
	})

	it('names itself only, its question a hint, when another asks first', () => {
		const question = 'Причина: что в работе дало сбою случиться'
		const { view } = answer({ id: CAUSE, empty: 'name', question })
		const empty = answerButton(view, CAUSE)
		expect(empty.text()).toBe('Причина')
		expect(empty.classes()).toContain('is-pending')
		expect(empty.attributes('title')).toBe(question)
		const described = ids(empty, 'aria-describedby').map((id) =>
			view.get(`#${id}`).text()
		)
		expect(described).toEqual([question, 'required'])
	})

	it('says why an answer is required by a condition, in the field too', async () => {
		const { view } = answer({
			id: CAUSE,
			empty: 'ask',
			condition: 'Вид сбоя',
		})
		expect(answerButton(view, CAUSE).get('.doc-answer-aside').text()).toBe(
			'needed since “Вид сбоя” is filled'
		)
		await openAnswer(view, CAUSE)
		const note = view.get('textarea').attributes('aria-describedby')!
		expect(view.get(`#${note}`).text()).toBe(
			'needed since “Вид сбоя” is filled'
		)
	})

	it('says an optional answer can be skipped when asked to, nothing else', () => {
		const { view } = answer({ id: CAUSE, empty: 'ask', required: false })
		const empty = answerButton(view, CAUSE)
		expect(empty.find('.doc-answer-aside').exists()).toBe(false)
		expect(empty.attributes('aria-describedby')).toBeUndefined()
		view.unmount()
		mounted.pop()
		const { view: hinted } = answer({
			id: CAUSE,
			empty: 'ask',
			required: false,
			skippable: true,
		})
		expect(
			answerButton(hinted, CAUSE).get('.doc-answer-aside').text()
		).toBe('can be skipped')
	})
})

const HANDOFF_COLUMNS: DocColumn[] = [
	{ key: 'who', title: 'Кто передаёт', required: true },
	{ key: 'what', title: 'Что передаёт: предмет передачи', required: false },
	{ key: 'kind', title: 'Вид сбоя', required: false },
	{ key: 'cause', title: 'Причина', required: { if_column: 'kind' } },
	{ key: 'note', title: 'Заметка', required: false },
]

const handoffs = (columns = HANDOFF_COLUMNS): ManyBlock => ({
	key: 'handoffs',
	title: 'Передачи и сбои',
	lesson: 'L5',
	rows: 'many',
	columns,
	items: [
		{
			id: 'A1',
			who: 'Марина',
			what: 'Замеры',
			kind: 'Сбой',
			cause: '',
			note: 'Звонит',
		},
		{ id: 'A2', who: 'Олег', what: 'Смета', kind: '', cause: '', note: '' },
		{ id: 'A3' },
	],
})

function withSections(...blocks: DocBlock[]) {
	api.document.value = { course: 'c', artifact: 'a', title: 'Документ', blocks }
}

/** A row's answer open with a draft, and the agent writes it: a conflict. */
function inConflict(key: string, row: string, column: string) {
	editor.open(answerId(key, row, column))
	editor.draft.value = 'Пишет'
	const doc = api.document.value!
	api.document.value = {
		...doc,
		blocks: doc.blocks.map((b) =>
			b.key === key && b.rows === 'many'
				? {
						...b,
						items: b.items.map((r) =>
							r.id === row ? { ...r, [column]: 'Агент' } : r
						),
				  }
				: b
		),
	}
}

/** A read of the document lands, as `useDocument` puts one on screen. */
function readLands(...blocks: DocBlock[]) {
	withSections(...blocks)
	api.reads.value!++
}

/** A record as its section renders it, from the document as it stands. */
function record(
	id: string,
	props: Partial<{
		block: string
		alone: boolean
		step: number
		hints: boolean
	}> = {}
) {
	const removed = vi.fn()
	const key = props.block ?? 'handoffs'
	const Host = defineComponent({
		setup: () => () => {
			const block = api.document.value!.blocks.find((b) => b.key === key)!
			const found = recordsOf(block).find((r) => r.id === id)
			return found
				? h(DocRecord, {
						block,
						record: found,
						alone: props.alone ?? false,
						step: props.step ?? null,
						hints: props.hints ?? false,
						editor,
						api,
						onRemoved: removed,
				  })
				: null
		},
	})
	const view = mount(Host, {
		attachTo: document.body,
		global: { mocks: { __ } },
	})
	mounted.push(view)
	return { view, removed }
}

describe('DocRecord', () => {
	beforeEach(() =>
		withSections(handoffs(), deal({ owner: 'Марина', kind: 'Сбой', cause: '' }))
	)

	const toggle = (view: VueWrapper) => view.get('h3 > button')
	const body = (view: VueWrapper) =>
		view.get(`#${toggle(view).attributes('aria-controls')}`)
	const paragraph = (view: VueWrapper, text: string) =>
		view.findAll('p').find((p) => p.text() === text)
	/** An answer's box, by its column, in a row of the handoffs or the deal. */
	const boxOf = (view: VueWrapper, column: string, row = 'A1') =>
		view.get(
			`#${answerBoxId(
				answerId(row === ONE_RECORD ? 'deal' : 'handoffs', row, column)
			)}`
		)
	/** The answers on the sheet, each by what starts it: label or question. */
	const heads = (view: VueWrapper) =>
		view
			.findAll('button.doc-answer')
			.map((b) => {
				const head = b.find('.doc-answer-runin')
				if (head.exists()) return head.text().replace(/\.$/, '')
				const question = b.find('.doc-answer-question')
				return question.exists() ? question.text() : b.text()
			})
	/** The answers the line offers, by their labels. */
	const offered = (view: VueWrapper) =>
		view.findAll('.doc-record-chip').map((b) => b.text())
	/** The line's way into an answer, by its label. */
	const offer = (view: VueWrapper, label: string) => {
		const found = view
			.findAll('.doc-record-chip')
			.find((b) => b.text() === label)
		if (!found) throw new Error(`no «${label}» in the line`)
		return found
	}

	it('names a row by its title column, in an h3 that collapses it', async () => {
		const { view } = record('A2')
		const control = toggle(view)
		expect(control.text()).toBe('Олег')
		expect(control.attributes('aria-expanded')).toBe('false')
		expect(body(view).isVisible()).toBe(false)
		await control.trigger('click')
		expect(control.attributes('aria-expanded')).toBe('true')
		expect(body(view).isVisible()).toBe(true)
		await control.trigger('click')
		expect(control.attributes('aria-expanded')).toBe('false')
		expect(body(view).isVisible()).toBe(false)
	})

	it('reads collapsed as its first two answers besides the title', async () => {
		const { view } = record('A1')
		const line = 'Что передаёт: Замеры · Вид сбоя: Сбой'
		expect(paragraph(view, line)).toBeUndefined()
		await toggle(view).trigger('click')
		expect(paragraph(view, line)?.isVisible()).toBe(true)
	})

	it('counts the gaps of a written row in a chip once it is collapsed', async () => {
		// Open, the gap asks its question itself.
		const { view } = record('A1')
		expect(view.text()).not.toContain('unanswered')
		await toggle(view).trigger('click')
		expect(view.text()).toContain('unanswered: 1')
		expect(record('A2').view.text()).not.toContain('unanswered')
		const blank = record('A3').view
		expect(toggle(blank).text()).toBe('Untitled')
		expect(blank.text()).not.toContain('unanswered')
	})

	it('opens a row with gaps, a blank one or the only one; closes the rest', () => {
		const expanded = (view: VueWrapper) =>
			toggle(view).attributes('aria-expanded')
		expect(expanded(record('A1').view)).toBe('true')
		expect(expanded(record('A2').view)).toBe('false')
		expect(expanded(record('A3').view)).toBe('true')
		expect(expanded(record('A2', { alone: true }).view)).toBe('true')
	})

	it('opens itself for one of its answers opened from elsewhere', async () => {
		const { view } = record('A2')
		// A hidden field takes no focus: the card shows before it is focused.
		const shownAtFocus: boolean[] = []
		focusSpy(() => shownAtFocus.push(body(view).isVisible()))
		editor.open(answerId('handoffs', 'A2', 'what'))
		await flushPromises()
		expect(toggle(view).attributes('aria-expanded')).toBe('true')
		expect(document.activeElement).toBe(field(view))
		expect(shownAtFocus).toEqual([true])
	})

	it('saves its open answer as it collapses', async () => {
		const { view } = record('A1')
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		editor.draft.value = 'Пишет'
		await toggle(view).trigger('click')
		await flushPromises()
		expect(api.setCell).toHaveBeenCalledWith(
			'handoffs',
			expect.objectContaining({ id: 'A1' }),
			'note',
			'Пишет'
		)
		expect(toggle(view).attributes('aria-expanded')).toBe('false')
	})

	it('marks an answer required by a condition that fired, and why', async () => {
		const fired = record('A1').view
		// Its one gap asks its question, saying why it is asked.
		expect(boxOf(fired, 'cause').get('.doc-answer-aside').text()).toBe(
			'needed since “Вид сбоя” is filled'
		)
		editor.open(answerId('handoffs', 'A1', 'cause'))
		await flushPromises()
		expect(fired.text()).toContain('needed since “Вид сбоя” is filled')
		editor.cancel()
		// No failure named in A2: its cause is optional, offered in the line.
		const quiet = record('A2', { alone: true }).view
		expect(offered(quiet)).toContain('Причина')
		expect(quiet.text()).not.toContain('needed since')
	})

	it('pairs short answers in a card and gives a long one its width', () => {
		const block = handoffs()
		const long =
			'Замеры, фото объекта и план помещения, без них технолог не начинает расчёт'
		block.items[0] = { ...block.items[0], what: long, cause: 'Спешка', note: '' }
		withSections(block)
		const { view } = record('A1')
		const paired = (text: string) =>
			view
				.findAll('.doc-record-grid > div')
				.find((box) => box.text().includes(text))!
				.classes()
				.includes('doc-record-pair')
		// «Кто» stands alone: its neighbour is long. The empty «Заметка» is
		// offered in the line and takes no place: «Вид сбоя» pairs with
		// «Причина».
		expect(paired('Марина')).toBe(false)
		expect(paired(long)).toBe(false)
		expect(paired('Сбой')).toBe(true)
		expect(paired('Спешка')).toBe(true)
	})

	it('labels an answer short to read and opens it under the full question', async () => {
		const { view } = record('A1')
		const box = boxOf(view, 'what')
		expect(box.get('.doc-answer-runin').text()).toBe('Что передаёт.')
		expect(box.text()).not.toContain('предмет передачи')
		editor.open(answerId('handoffs', 'A1', 'what'))
		await flushPromises()
		const question = 'Что передаёт: предмет передачи'
		expect(box.get('p').text()).toBe(question)
		const named = field(view).getAttribute('aria-labelledby')!
		expect(document.getElementById(named)?.textContent?.trim()).toBe(question)
	})

	it('labels in full two answers whose short labels would be the same', () => {
		withSections(
			handoffs(
				HANDOFF_COLUMNS.map((c) =>
					c.key === 'kind'
						? { ...c, title: 'Вид сбоя: как назвать' }
						: c.key === 'note'
						? { ...c, title: 'Вид сбоя: кто заметил' }
						: c
				)
			)
		)
		const { view } = record('A1')
		const label = (column: string) =>
			boxOf(view, column).get('.doc-answer-runin').text()
		expect(label('kind')).toBe('Вид сбоя: как назвать.')
		expect(label('note')).toBe('Вид сбоя: кто заметил.')
		expect(label('what')).toBe('Что передаёт.')
	})

	it('asks its first gap by its label and the rest of the question, names the others', () => {
		const block = handoffs()
		block.items[0] = { ...block.items[0], who: '' }
		block.columns = block.columns.map((c) =>
			c.key === 'who' ? { ...c, title: 'Кто передаёт: имя и роль' } : c
		)
		withSections(block)
		const { view } = record('A1')
		const who = boxOf(view, 'who').get('button')
		expect(who.get('.doc-answer-runin').text()).toBe('Кто передаёт.')
		expect(who.get('.doc-answer-question').text()).toBe('Имя и роль')
		// The second gap waits its turn: its label only, the question a hint.
		const cause = boxOf(view, 'cause').get('button')
		expect(cause.classes()).toContain('is-pending')
		expect(cause.text()).toBe('Причина')
		expect(cause.attributes('title')).toBe('Причина')
	})

	it('sets a «one» section’s answers in a column, unpaired', () => {
		const { view } = record(ONE_RECORD, { block: 'deal' })
		expect(view.find('.doc-record-grid').exists()).toBe(false)
		expect(view.find('.doc-record-pair').exists()).toBe(false)
	})

	it('shows a «one» section as its answers in a column, with no card', () => {
		const { view } = record(ONE_RECORD, { block: 'deal' })
		expect(view.find('h3').exists()).toBe(false)
		expect(view.find('[aria-expanded]').exists()).toBe(false)
		expect(view.text()).not.toContain('Delete record')
		expect(heads(view)).toEqual(['Кто отвечает', 'Вид сбоя', 'Причина'])
	})

	it('shows its required answers and offers the optional ones left empty', async () => {
		const { view } = record('A2', { alone: true })
		expect(heads(view)).toEqual(['Кто передаёт', 'Что передаёт'])
		const line = view.get('.doc-record-more')
		expect(line.text().startsWith('You can also write:')).toBe(true)
		expect(offered(view)).toEqual(['Вид сбоя', 'Причина', 'Заметка'])
		// The question is the way's hint.
		expect(offer(view, 'Заметка').attributes('title')).toBe('Заметка')
		await offer(view, 'Заметка').trigger('click')
		await flushPromises()
		expect(editor.editing.value).toBe(answerId('handoffs', 'A2', 'note'))
		expect(document.activeElement).toBe(field(view))
		expect(offered(view)).toEqual(['Вид сбоя', 'Причина'])
	})

	it('takes the focus to the answer whose offer it was on, of several that come', async () => {
		const row = (kind: string, note: string) =>
			withSections({
				...handoffs(),
				items: [{ id: 'A2', who: 'Олег', what: 'Смета', kind, note }],
			})
		row('', '')
		const { view } = record('A2', { alone: true })
		;(offer(view, 'Заметка').element as HTMLElement).focus()
		// The agent fills both at once.
		row('Сбой', 'Звонит')
		await flushPromises()
		expect(document.activeElement).toBe(
			boxOf(view, 'note', 'A2').get('button').element
		)
	})

	it('pairs answers by what they show: a long question takes the card’s width', () => {
		withSections(
			handoffs(
				HANDOFF_COLUMNS.map((c) =>
					c.key === 'kind'
						? {
								...c,
								title:
									'Вид сбоя: не пришло, пришло поздно, не полностью, не то или не туда',
						  }
						: c
				)
			)
		)
		const { view } = record('A2', { alone: true, hints: true })
		const pair = (column: string) =>
			boxOf(view, column, 'A2').classes().includes('doc-record-pair')
		expect(pair('kind')).toBe(false)
		expect(pair('cause')).toBe(true)
		expect(pair('note')).toBe(true)
	})

	it('has no such line with nothing to offer', () => {
		expect(record('A1').view.find('.doc-record-more').exists()).toBe(false)
	})

	it('asks every empty question with the hints on, the optional ones skippable', () => {
		const { view } = record('A2', { alone: true, hints: true })
		expect(view.find('.doc-record-more').exists()).toBe(false)
		expect(heads(view)).toEqual([
			'Кто передаёт',
			'Что передаёт',
			'Вид сбоя',
			'Причина',
			'Заметка',
		])
		expect(view.findAll('.doc-answer-aside').map((a) => a.text())).toEqual([
			'can be skipped',
			'can be skipped',
			'can be skipped',
		])
		expect(view.find('.is-pending').exists()).toBe(false)
	})

	it('takes an offered answer to the answer in conflict that holds it', async () => {
		const { view } = record('A2', { alone: true })
		const other = record('A1')
		inConflict('handoffs', 'A1', 'note')
		await flushPromises()
		expect(editor.conflict.value).toBe('Агент')
		const way = offer(view, 'Вид сбоя')
		;(way.element as HTMLElement).focus()
		await way.trigger('click')
		await flushPromises()
		expect(editor.editing.value).toBe(answerId('handoffs', 'A1', 'note'))
		expect(document.activeElement).toBe(field(other.view))
	})

	it('takes the focus back to its place in the line when an offered answer closes empty', async () => {
		const { view } = record('A2', { alone: true })
		await offer(view, 'Заметка').trigger('click')
		await flushPromises()
		await key(field(view), { key: 'Escape' })
		expect(editor.editing.value).toBeNull()
		expect(document.activeElement).toBe(offer(view, 'Заметка').element)
	})

	it('takes the focus to the line when a cleared answer leaves as its write lands', async () => {
		let land = () => {}
		optimisticCells(
			() => new Promise<Write>((resolve) => (land = () => resolve(taken)))
		)
		const { view } = record('A1')
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		editor.draft.value = ''
		await key(field(view), { key: 'Enter', ctrlKey: true })
		await flushPromises()
		// In flight, the emptied answer stays, the focus on it.
		const answer = boxOf(view, 'note').get('button')
		expect(answer.text()).toContain('Saving…')
		expect(document.activeElement).toBe(answer.element)
		land()
		await flushPromises()
		// Empty and optional, it is offered in the line now: not the top of
		// the page.
		expect(document.activeElement).toBe(offer(view, 'Заметка').element)
	})

	it('leaves the focus alone when an answer leaves with none in the record', async () => {
		const { view } = record('A1')
		expect(document.activeElement).toBe(document.body)
		// The agent clears an optional answer of the open card.
		;(api.document.value!.blocks[0] as ManyBlock).items[0].note = ''
		await flushPromises()
		expect(view.text()).not.toContain('Звонит')
		expect(document.activeElement).toBe(document.body)
	})

	it('hands its focus to the answer the agent fills in its stead', async () => {
		const row = (note: string) =>
			withSections({
				...handoffs(),
				items: [{ id: 'A2', who: 'Олег', what: 'Смета', kind: '', note }],
			})
		row('')
		const { view } = record('A2', { alone: true })
		const way = offer(view, 'Заметка').element as HTMLElement
		way.focus()
		row('Звонит')
		await flushPromises()
		expect(offered(view)).toEqual(['Вид сбоя', 'Причина'])
		expect(document.activeElement).toBe(boxOf(view, 'note', 'A2').get('button').element)
		expect(editor.editing.value).toBeNull()
	})

	it('deletes a row and hands its values over for «Return»', async () => {
		const { view, removed } = record('A1')
		await button(view, 'Delete record').trigger('click')
		await flushPromises()
		expect(api.deleteRow).toHaveBeenCalledWith('handoffs', 'A1')
		expect(view.find('h3').exists()).toBe(false)
		expect(removed).toHaveBeenCalledTimes(1)
		const [entry] = removed.mock.calls[0]
		expect(entry.title).toBe('Марина')
		expect(entry.values).toEqual({
			who: 'Марина',
			what: 'Замеры',
			kind: 'Сбой',
			note: 'Звонит',
		})
		await expect(entry.deleted).resolves.toBe(true)
	})

	it('tells the page when the server refused the deletion', async () => {
		api.deleteRow.mockResolvedValue(null)
		const { view, removed } = record('A1')
		await button(view, 'Delete record').trigger('click')
		await flushPromises()
		await expect(removed.mock.calls[0][0].deleted).resolves.toBe(false)
	})

	it('offers deletion on an open card only', () => {
		const { view } = record('A2')
		expect(button(view, 'Delete record').isVisible()).toBe(false)
	})

	it('deletes once the row’s write in flight has landed', async () => {
		let land = () => {}
		optimisticCells(
			() => new Promise<Write>((resolve) => (land = () => resolve(taken)))
		)
		const { view, removed } = record('A1')
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		editor.draft.value = 'Пишет'
		void editor.save()
		await button(view, 'Delete record').trigger('click')
		await flushPromises()
		expect(api.deleteRow).not.toHaveBeenCalled()
		land()
		await flushPromises()
		expect(api.deleteRow).toHaveBeenCalledWith('handoffs', 'A1')
		expect(removed.mock.calls[0][0].values.note).toBe('Пишет')
	})

	it('keeps the row when the write it waited for is refused', async () => {
		let land = (_answer: Write) => {}
		api.setCell.mockImplementation(
			() => new Promise<Write>((resolve) => (land = resolve))
		)
		const { view, removed } = record('A1')
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		editor.draft.value = 'Пишет'
		void editor.save()
		await button(view, 'Delete record').trigger('click')
		land(null)
		await flushPromises()
		// The refusal and its «Try again» show in the card: the text is the
		// student's to save before the row goes.
		expect(api.deleteRow).not.toHaveBeenCalled()
		expect(removed).not.toHaveBeenCalled()
		expect(view.text()).toContain('Not saved. Your text is still here.')
	})

	it('keeps the row when a retry it waited for is refused again', async () => {
		let land = (_answer: Write) => {}
		api.setCell
			.mockResolvedValueOnce(null)
			.mockImplementationOnce(
				() => new Promise<Write>((resolve) => (land = resolve))
			)
		const { view } = record('A1')
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		editor.draft.value = 'Пишет'
		await editor.save()
		await flushPromises()
		await button(view, 'Try again').trigger('click')
		await button(view, 'Delete record').trigger('click')
		land(null)
		await flushPromises()
		expect(api.deleteRow).not.toHaveBeenCalled()
	})

	it('opens again for a write refused after it collapsed', async () => {
		let land = (_answer: Write) => {}
		api.setCell.mockImplementation(
			() => new Promise<Write>((resolve) => (land = resolve))
		)
		const { view } = record('A1')
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		editor.draft.value = 'Пишет'
		await toggle(view).trigger('click')
		expect(toggle(view).attributes('aria-expanded')).toBe('false')
		land(null)
		await flushPromises()
		expect(toggle(view).attributes('aria-expanded')).toBe('true')
		expect(body(view).text()).toContain('Not saved. Your text is still here.')
	})

	it('asks a blank row’s first question, offering the optional ones', () => {
		const { view } = record('A3')
		expect(heads(view)).toEqual(['Кто передаёт'])
		expect(offered(view)).toEqual([
			'Что передаёт',
			'Вид сбоя',
			'Причина',
			'Заметка',
		])
	})

	it('asks for the answer a filled one makes required', async () => {
		optimisticCells()
		const { view } = record('A2', { alone: true })
		await offer(view, 'Вид сбоя').trigger('click')
		await flushPromises()
		editor.draft.value = 'Сбой'
		await editor.save()
		await flushPromises()
		// The cause is required now, and it is the first gap: it asks.
		const cause = boxOf(view, 'cause', 'A2').get('button')
		expect(cause.classes()).not.toContain('is-pending')
		expect(cause.get('.doc-answer-aside').text()).toBe(
			'needed since “Вид сбоя” is filled'
		)
		expect(offered(view)).toEqual(['Заметка'])
	})

	it('opens again for a retry refused after it collapsed', async () => {
		let land = (_answer: Write) => {}
		api.setCell
			.mockResolvedValueOnce(null)
			.mockImplementationOnce(
				() => new Promise<Write>((resolve) => (land = resolve))
			)
		const { view } = record('A1')
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		editor.draft.value = 'Пишет'
		await editor.save()
		await flushPromises()
		await button(view, 'Try again').trigger('click')
		await toggle(view).trigger('click')
		expect(toggle(view).attributes('aria-expanded')).toBe('false')
		land(null)
		await flushPromises()
		expect(toggle(view).attributes('aria-expanded')).toBe('true')
	})

	it('keeps the row when one of its answers opened while it waited', async () => {
		let land = (_answer: Write) => {}
		api.setCell.mockImplementation(
			() => new Promise<Write>((resolve) => (land = resolve))
		)
		const { view } = record('A1')
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		editor.draft.value = 'Пишет'
		void editor.save()
		await button(view, 'Delete record').trigger('click')
		// The gaps panel opens one of its answers meanwhile.
		editor.open(answerId('handoffs', 'A1', 'cause'))
		land(taken)
		await flushPromises()
		expect(api.deleteRow).not.toHaveBeenCalled()
	})

	it('leaves the focus in an open answer as «Delete record» is pressed', () => {
		const { view } = record('A1')
		// Pressed, «Delete record» leaves the focus in the field: a save the
		// blur started could be refused before the click, unseen by it.
		expect(pressKeepsFocus(button(view, 'Delete record'))).toBe(true)
	})

	it('mounts open on an answer of its already open in the editor', () => {
		editor.open(answerId('handoffs', 'A2', 'what'))
		const { view } = record('A2')
		expect(toggle(view).attributes('aria-expanded')).toBe('true')
	})

	it('takes no edits on a deleted row still on the page', async () => {
		// The read back failed: the row is gone from the server, not the page.
		api.deleteRow.mockResolvedValue(taken)
		const { view } = record('A1')
		await button(view, 'Delete record').trigger('click')
		await flushPromises()
		expect(body(view).find('[inert]').exists()).toBe(true)
	})

	it('takes no edits on a row while it is being deleted', async () => {
		let done = (_answer: Write) => {}
		api.deleteRow.mockImplementation(
			() => new Promise<Write>((resolve) => (done = resolve))
		)
		const { view } = record('A1')
		await button(view, 'Delete record').trigger('click')
		await flushPromises()
		const answers = body(view).get('[inert]')
		expect(answers.text()).toContain('Марина')
		done(null)
		await flushPromises()
		expect(view.find('[inert]').exists()).toBe(false)
	})

	it('hands the focus back once as an answer closes from inside', async () => {
		const { view } = record('A1')
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		const focused = focusSpy()
		await key(field(view), { key: 'Enter', ctrlKey: true })
		await flushPromises()
		// The answer, still on the page, takes it; the line and the title do
		// not take it first.
		const answer = boxOf(view, 'note').get('button')
		expect(focused).toEqual([answer.element])
	})

	it('keeps the focus on «Delete record» as it saves an open answer', async () => {
		let done = (_answer: Write) => {}
		api.deleteRow.mockImplementation(
			() => new Promise<Write>((resolve) => (done = resolve))
		)
		const { view } = record('A1')
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		editor.draft.value = 'Пишет'
		const remove = button(view, 'Delete record')
		await remove.trigger('click')
		await flushPromises()
		expect(api.setCell).toHaveBeenCalledWith(
			'handoffs',
			expect.objectContaining({ id: 'A1' }),
			'note',
			'Пишет'
		)
		expect(api.deleteRow).toHaveBeenCalledTimes(1)
		expect(document.activeElement).toBe(remove.element)
		done(null)
		await flushPromises()
	})

	it('forgets a refused text it deletes, and returns it with the record', async () => {
		api.setCell.mockResolvedValueOnce(null)
		const { view, removed } = record('A1')
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		editor.draft.value = 'Пишет'
		await editor.save()
		await flushPromises()
		expect(view.text()).toContain('Not saved. Your text is still here.')
		await button(view, 'Delete record').trigger('click')
		await flushPromises()
		expect(api.deleteRow).toHaveBeenCalledTimes(1)
		// The student deleted it, not the agent: nothing to hand over as lost.
		expect(editor.dropped.value).toEqual([])
		expect(removed.mock.calls[0][0].values.note).toBe('Пишет')
	})

	it('keeps a refused text when the deletion is refused too', async () => {
		api.setCell.mockResolvedValueOnce(null)
		api.deleteRow.mockResolvedValue(null)
		const { view } = record('A1')
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		editor.draft.value = 'Пишет'
		await editor.save()
		await flushPromises()
		await button(view, 'Delete record').trigger('click')
		await flushPromises()
		expect(editor.failed.value).toEqual({
			[answerId('handoffs', 'A1', 'note')]: 'Пишет',
		})
		expect(view.text()).toContain('Not saved. Your text is still here.')
	})

	it('deletes once for a double click', async () => {
		let done = (_answer: Write) => {}
		api.deleteRow.mockImplementation(
			() => new Promise<Write>((resolve) => (done = resolve))
		)
		const { view } = record('A1')
		const remove = button(view, 'Delete record')
		await remove.trigger('click')
		await remove.trigger('click')
		await flushPromises()
		expect(api.deleteRow).toHaveBeenCalledTimes(1)
		done(null)
		await flushPromises()
	})

	it('deletes nothing once it left the page while it waited', async () => {
		let land = (_answer: Write) => {}
		api.setCell.mockImplementation(
			() => new Promise<Write>((resolve) => (land = resolve))
		)
		const { view } = record('A1')
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		editor.draft.value = 'Пишет'
		void editor.save()
		await button(view, 'Delete record').trigger('click')
		view.unmount()
		mounted.splice(mounted.indexOf(view), 1)
		land(taken)
		await flushPromises()
		expect(api.deleteRow).not.toHaveBeenCalled()
	})

	it('neither deletes nor collapses over an answer in conflict', async () => {
		const { view } = record('A1')
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		editor.draft.value = 'Пишет'
		// The agent writes the same answer meanwhile.
		;(api.document.value!.blocks[0] as ManyBlock).items[0].note = 'Агент'
		await flushPromises()
		expect(editor.conflict.value).toBe('Агент')
		await button(view, 'Delete record').trigger('click')
		await flushPromises()
		expect(api.deleteRow).not.toHaveBeenCalled()
		await toggle(view).trigger('click')
		expect(toggle(view).attributes('aria-expanded')).toBe('true')
		expect(editor.editing.value).toBe(answerId('handoffs', 'A1', 'note'))
	})

	it('does not collapse while it is being deleted', async () => {
		let done = (_answer: Write) => {}
		api.deleteRow.mockImplementation(
			() => new Promise<Write>((resolve) => (done = resolve))
		)
		const { view } = record('A1')
		await button(view, 'Delete record').trigger('click')
		expect(toggle(view).attributes('aria-disabled')).toBe('true')
		await toggle(view).trigger('click')
		expect(toggle(view).attributes('aria-expanded')).toBe('true')
		done(null)
		await flushPromises()
	})

	it('takes the focus when the section hands it on', async () => {
		const card = record('A2').view
		card.findComponent(DocRecord).vm.focus()
		expect(document.activeElement).toBe(toggle(card).element)
		const one = record(ONE_RECORD, { block: 'deal' }).view
		one.findComponent(DocRecord).vm.focus()
		expect(document.activeElement).toBe(one.get('button').element)
	})

	it('keeps asking a «one»’s questions wherever the student goes', async () => {
		withSections(handoffs(), deal({ owner: '', kind: '', cause: '' }))
		api.setField.mockImplementation(
			async (_block: string, key: string, text: string) => {
				const one = api.document.value!.blocks[1] as OneBlock
				one.values = { ...one.values, [key]: text }
				return taken
			}
		)
		const { view } = record(ONE_RECORD, { block: 'deal' })
		expect(heads(view)).toEqual(['Кто отвечает'])
		expect(offered(view)).toEqual(['Вид сбоя', 'Причина'])
		editor.open(answerId('deal', ONE_RECORD, 'owner'))
		await flushPromises()
		editor.draft.value = 'Нина'
		await editor.save()
		await flushPromises()
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		expect(heads(view)).toEqual(['Кто отвечает'])
		expect(offered(view)).toEqual(['Вид сбоя', 'Причина'])
	})

	it('takes the focus to its title when it collapses over an open answer', async () => {
		const { view } = record('A1')
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		// Activated with the focus still in the field (a script, a voice
		// command): the field goes, and the whole body with it.
		await toggle(view).trigger('click')
		await flushPromises()
		expect(toggle(view).attributes('aria-expanded')).toBe('false')
		expect(document.activeElement).toBe(toggle(view).element)
	})

	it('heads its groups of answers when there is more than one', async () => {
		const grouped = (group: (i: number) => string) =>
			handoffs(HANDOFF_COLUMNS.map((c, i) => ({ ...c, group: group(i) })))
		withSections(grouped((i) => (i < 2 ? 'Передача' : 'Сбой')))
		const { view } = record('A1')
		expect(view.findAll('h4').map((h) => h.text())).toEqual([
			'Передача',
			'Сбой',
		])
		withSections(grouped(() => 'Передача'))
		await flushPromises()
		expect(view.findAll('h4')).toHaveLength(0)
	})

	/** The handoffs with a group a column, by column key. */
	const inGroups = (groups: Record<string, string>) =>
		handoffs(HANDOFF_COLUMNS.map((c) => ({ ...c, group: groups[c.key] })))

	it('heads a group that comes back as a run of its own, in column order', () => {
		withSections(
			inGroups({
				who: 'Передача',
				what: 'Передача',
				kind: 'Сбой',
				cause: 'Сбой',
				note: 'Передача',
			})
		)
		const { view } = record('A1')
		expect(view.findAll('h4').map((h) => h.text())).toEqual([
			'Передача',
			'Сбой',
			'Передача',
		])
		// Each heading over its own answers.
		const runs = view
			.findAll('.doc-record-group')
			.map((run) =>
				run
					.findAllComponents(DocAnswer)
					.map((a: VueWrapper) => (a.vm.$props as { id: string }).id)
			)
		expect(runs).toEqual([
			['who', 'what'].map((c) => answerId('handoffs', 'A1', c)),
			['kind', 'cause'].map((c) => answerId('handoffs', 'A1', c)),
			[answerId('handoffs', 'A1', 'note')],
		])
	})

	it('heads the groups with answers shown, offering the rest under their names', () => {
		withSections(
			inGroups({
				who: 'Передача',
				what: 'Передача',
				kind: 'Сбой',
				cause: 'Сбой',
				note: 'Заметки',
			})
		)
		// Олег's handoff has no failure and no note: those are offered.
		const { view } = record('A2', { alone: true })
		expect(view.findAll('h4').map((h) => h.text())).toEqual(['Передача'])
		const lines = view.findAll('.doc-record-more')
		expect(lines.map((l) => l.text().split(':')[0])).toEqual([
			'Сбой',
			'Заметки',
		])
		expect(lines.map((l) => l.findAll('button').map((b) => b.text()))).toEqual(
			[['Вид сбоя', 'Причина'], ['Заметка']]
		)
	})

	it('heads a group once one of its answers is opened from elsewhere', async () => {
		withSections(
			inGroups({
				who: 'Передача',
				what: 'Передача',
				kind: 'Сбой',
				cause: 'Сбой',
				note: 'Заметки',
			})
		)
		const { view } = record('A2')
		// As «In short» opens an answer: through the editor.
		editor.open(answerId('handoffs', 'A2', 'note'))
		await flushPromises()
		expect(view.findAll('h4').map((h) => h.text())).toEqual([
			'Передача',
			'Заметки',
		])
		expect(offered(view)).toEqual(['Вид сбоя', 'Причина'])
		expect(document.activeElement).toBe(view.get('textarea').element)
	})

	it('heads nothing in a section without groups', () => {
		const { view } = record('A1')
		expect(view.findAll('h4')).toHaveLength(0)
		expect(toggle(view).text()).toBe('Марина')
	})

	it('names a chain section’s record by its step, above its title', () => {
		withSections({ ...handoffs(), chain: { who: 'what' } })
		const { view } = record('A2', { step: 2 })
		expect(toggle(view).get('.doc-record-step').text()).toBe('Step 2')
		expect(toggle(view).get('.doc-record-title').text()).toBe('Олег')
	})

	// #961: on a phone the chips leave the title its width — they go up into
	// a line over it, with the step (the CSS moves them by these classes).
	it('puts its chips in a line over the title, the step with them', async () => {
		withSections({ ...handoffs(), chain: { who: 'what' } })
		const chipped = record('A1', { step: 1 }).view
		// Collapsed, the card counts its gaps on its title.
		await toggle(chipped).trigger('click')
		const over = chipped.get('.doc-record-over')
		// After the heading, as before: read after the title.
		expect(
			chipped.get('h3').element.compareDocumentPosition(over.element) &
				Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy()
		const shown = over.get('.doc-record-over-step')
		expect(shown.text()).toBe('Step 1')
		expect(shown.attributes('aria-hidden')).toBe('true')
		expect(over.text()).toContain('unanswered: 1')
		// The title's button still says its step, hidden from the eye there.
		const step = toggle(chipped).get('.doc-record-step')
		expect(step.text()).toBe('Step 1')
		expect(step.classes()).toContain('doc-record-step-moved')

		const plain = record('A2', { step: 2 }).view
		expect(plain.find('.doc-record-over').exists()).toBe(false)
		expect(toggle(plain).get('.doc-record-step').classes()).not.toContain(
			'doc-record-step-moved'
		)
	})
})

/** The document the sections are in, as the page hands it down. */
const PLACE: DocumentPlace = {
	course: 'c',
	courseTitle: 'Передача работы',
	artifact: 'a',
	documentTitle: 'Документ',
	space: 'acme',
}

/** A section as the page renders it, from the document as it stands. */
function section(
	key: string,
	props: Partial<{
		next: boolean
		hints: boolean
		/** The page renders a change a moment after the store has it. */
		lags: boolean
	}> = {}
) {
	const removed = vi.fn<(entry: SectionRemoved) => void>()
	const Host = defineComponent({
		setup: () => {
			const shown = shallowRef(api.document.value)
			watch(
				() => api.document.value,
				(doc) => queueMicrotask(() => (shown.value = doc)),
				{ flush: 'post' }
			)
			return () => {
				const doc = (props.lags ? shown.value : api.document.value)!
				const i = doc.blocks.findIndex((b) => b.key === key)
				return h(DocSection, {
					block: doc.blocks[i],
					number: i + 1,
					place: { ...PLACE, documentTitle: doc.title },
					next: props.next ?? false,
					hints: props.hints ?? false,
					editor,
					api,
					onRemoved: removed,
				})
			}
		},
	})
	const view = mount(Host, {
		attachTo: document.body,
		global: { mocks: { __ }, stubs: { 'router-link': RouterLinkStub } },
	})
	mounted.push(view)
	return { view, removed }
}

const blankDeal = () => deal({ owner: '', kind: '', cause: '' })
const blankHandoffs = (): ManyBlock => ({ ...handoffs(), items: [] })

describe('DocSection', () => {
	beforeEach(() =>
		withSections(handoffs(), deal({ owner: 'Марина', kind: 'Сбой', cause: '' }))
	)

	const heading = (view: VueWrapper) => view.get('h2')
	const cards = (view: VueWrapper) => view.findAll('h3 > button')

	// learning-services#975: the sheet reads clean. What the section is for
	// is a hint, its lesson is in the contents, and no chip says how far it is.
	it('heads the section with its number and title alone', () => {
		withSections({ ...handoffs(), description: 'Кто кому что передаёт.' })
		const { view } = section('handoffs')
		expect(view.get('section').attributes('id')).toBe('section-handoffs')
		expect(heading(view).text()).toBe('1 Передачи и сбои')
		expect(heading(view).classes()).toContain('text-ink-gray-9')
		expect(view.text()).not.toContain('Кто кому что передаёт.')
		expect(view.findComponent(RouterLinkStub).exists()).toBe(false)
		// A row is written, the server does not count it done: no «draft».
		expect(view.text()).not.toContain('draft')
	})

	it('says what it is for with the hints on', () => {
		withSections({ ...handoffs(), description: 'Кто кому что передаёт.' })
		const { view } = section('handoffs', { hints: true })
		expect(view.get('[data-testid="section-description"]').text()).toBe(
			'Кто кому что передаёт.'
		)
	})

	it('has no chip once done', () => {
		withSections({ ...handoffs(), filled: true })
		const { view } = section('handoffs')
		expect(view.text()).not.toContain('draft')
		expect(view.text()).not.toContain('empty')
	})

	it('shows a record card per row, the only one expanded', () => {
		expect(cards(section('handoffs').view)).toHaveLength(3)
		withSections({ ...handoffs(), items: [handoffs().items[1]] })
		const { view } = section('handoffs')
		expect(cards(view)).toHaveLength(1)
		expect(cards(view)[0].attributes('aria-expanded')).toBe('true')
	})

	it('expands a collapsed card the address leads to', async () => {
		const { view } = section('handoffs')
		const card = () =>
			view.get('#record-handoffs-A2').get('h3 > button').attributes()
		expect(card()['aria-expanded']).toBe('false')
		const shown = (
			view.getComponent(DocSection).vm as unknown as {
				reveal: (id: string) => boolean
			}
		).reveal('A2')
		await flushPromises()
		expect(shown).toBe(true)
		expect(card()['aria-expanded']).toBe('true')
		// Not on the page: the page falls back to the section.
		expect(
			(
				view.getComponent(DocSection).vm as unknown as {
					reveal: (id: string) => boolean
				}
			).reveal('A9')
		).toBe(false)
	})

	it('shows a «one» section as its answers', () => {
		const { view } = section('deal')
		expect(view.findAll('h3 > button')).toHaveLength(0)
		expect(view.text()).toContain('Марина')
	})

	it('adds a record at the end and opens its first question', async () => {
		const { view } = section('handoffs')
		await button(view, 'Add record').trigger('click')
		await flushPromises()
		expect(api.addRow).toHaveBeenCalledWith('handoffs', {})
		expect(cards(view)).toHaveLength(4)
		expect(editor.editing.value).toBe(answerId('handoffs', 'N1', 'who'))
		expect(document.activeElement).toBe(view.get('textarea').element)
	})

	it('opens the new record when the page renders it after the read', async () => {
		const { view } = section('handoffs', { lags: true })
		await button(view, 'Add record').trigger('click')
		await flushPromises()
		expect(editor.editing.value).toBe(answerId('handoffs', 'N1', 'who'))
	})

	it('adds one record for a double click', async () => {
		let land = () => {}
		api.addRow.mockImplementation(
			(key: string, values: Record<string, string>) =>
				new Promise((resolve) => (land = () => resolve(withRow(key, values))))
		)
		const { view } = section('handoffs')
		const add = button(view, 'Add record')
		await add.trigger('click')
		await add.trigger('click')
		land()
		await flushPromises()
		expect(api.addRow).toHaveBeenCalledTimes(1)
	})

	it('adds no second record while the first is not read yet', async () => {
		// Created, but the read back failed: the page does not have it.
		api.addRow.mockResolvedValueOnce('N9')
		const { view } = section('handoffs')
		const add = button(view, 'Add record')
		await add.trigger('click')
		await flushPromises()
		expect(add.attributes('aria-disabled')).toBe('true')
		expect(editor.editing.value).toBe(null)
		await add.trigger('click')
		await flushPromises()
		expect(api.addRow).toHaveBeenCalledTimes(1)
		// The next read brings it, and its first question opens.
		readLands({ ...handoffs(), items: [...handoffs().items, { id: 'N9' }] })
		await flushPromises()
		expect(add.attributes('aria-disabled')).toBeUndefined()
		expect(editor.editing.value).toBe(answerId('handoffs', 'N9', 'who'))
	})

	it('waits no more once a read shows the unread row deleted', async () => {
		api.addRow.mockResolvedValueOnce('N9')
		const { view } = section('handoffs')
		const add = button(view, 'Add record')
		await add.trigger('click')
		await flushPromises()
		readLands(handoffs())
		await flushPromises()
		expect(add.attributes('aria-disabled')).toBeUndefined()
		expect(editor.editing.value).toBe(null)
	})

	it('keeps waiting through a change that is not a read', async () => {
		api.addRow.mockResolvedValueOnce('N9')
		const { view } = section('handoffs')
		const add = button(view, 'Add record')
		await add.trigger('click')
		await flushPromises()
		// An optimistic edit of a cell: the document changes, nothing is read.
		withSections({
			...handoffs(),
			items: handoffs().items.map((r) =>
				r.id === 'A1' ? { ...r, note: 'Пишет' } : r
			),
		})
		await flushPromises()
		expect(add.attributes('aria-disabled')).toBe('true')
		await add.trigger('click')
		expect(api.addRow).toHaveBeenCalledTimes(1)
	})

	it('adds no record while another answer is in conflict, the focus on it', async () => {
		withSections(handoffs(), { ...handoffs(), key: 'other' })
		inConflict('other', 'A1', 'note')
		await flushPromises()
		section('other')
		const { view } = section('handoffs')
		const add = button(view, 'Add record')
		;(add.element as HTMLElement).focus()
		await add.trigger('click')
		await flushPromises()
		expect(api.addRow).not.toHaveBeenCalled()
		// The click is not silent: the student lands on the choice to make.
		expect(document.activeElement).toBe(
			document.getElementById(answerFieldId(answerId('other', 'A1', 'note')))
		)
	})

	it('adds again in another document while a row for the last is on its way', async () => {
		let land = () => {}
		api.addRow.mockImplementationOnce(
			(key: string, values: Record<string, string>) =>
				new Promise((resolve) => (land = () => resolve(withRow(key, values))))
		)
		const { view } = section('handoffs')
		const add = button(view, 'Add record')
		await add.trigger('click')
		expect(add.attributes('aria-disabled')).toBe('true')
		// The page opens another document with the same section.
		api.showsOpened.value = false
		readLands(handoffs())
		api.showsOpened.value = true
		await flushPromises()
		expect(add.attributes('aria-disabled')).toBeUndefined()
		land()
		await flushPromises()
		// The last document's row opens nothing here.
		expect(editor.editing.value).toBe(null)
		await add.trigger('click')
		await flushPromises()
		expect(api.addRow).toHaveBeenCalledTimes(2)
	})

	it('waits for nothing when the read back shows the new row deleted', async () => {
		// The agent deleted the row before the read back: the read has none.
		api.addRow.mockImplementationOnce(async () => {
			readLands(handoffs())
			return 'N9'
		})
		const { view } = section('handoffs')
		const add = button(view, 'Add record')
		await add.trigger('click')
		await flushPromises()
		expect(add.attributes('aria-disabled')).toBeUndefined()
	})

	it('adds again after the record it added was deleted', async () => {
		const { view } = section('handoffs')
		await button(view, 'Add record').trigger('click')
		await flushPromises()
		const added = view.findAllComponents(DocRecord)[3]
		editor.cancel()
		await button(added, 'Delete record').trigger('click')
		await flushPromises()
		await button(view, 'Add record').trigger('click')
		await flushPromises()
		expect(api.addRow).toHaveBeenCalledTimes(2)
	})

	it('opens no new record over an answer opened while it was on its way', async () => {
		let land = () => {}
		api.addRow.mockImplementation(
			(key: string, values: Record<string, string>) =>
				new Promise((resolve) => (land = () => resolve(withRow(key, values))))
		)
		const { view } = section('handoffs')
		await button(view, 'Add record').trigger('click')
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		land()
		await flushPromises()
		// The row is there, its question waits: the student is writing.
		expect(cards(view)).toHaveLength(4)
		expect(editor.editing.value).toBe(answerId('handoffs', 'A1', 'note'))
	})

	it('stays open when the last answer is cleared under an open one', async () => {
		withSections(deal({ owner: 'Марина', kind: '', cause: '' }))
		const { view } = section('deal')
		editor.open(OWNER)
		await flushPromises()
		// The agent clears the answer the student has open.
		agentWrites({ owner: '' })
		await flushPromises()
		expect(view.text()).not.toContain('Filled in lesson')
		expect(view.find('textarea').exists()).toBe(true)
	})

	it('has no «Add record» in a «one» section', () => {
		const { view } = section('deal')
		expect(view.findAll('button').some((b) => b.text() === 'Add record')).toBe(
			false
		)
	})

	describe('not started', () => {
		beforeEach(() => withSections(blankHandoffs(), blankDeal()))

		/** A folded section's heading, the way to start it. */
		const folded = (view: VueWrapper) =>
			view.find('h2 > button.doc-section-fold')

		it('folds to its quiet heading, a way to start it', () => {
			const { view } = section('deal')
			const way = folded(view)
			expect(way.exists()).toBe(true)
			expect(heading(view).text()).toBe('2 Договорённость')
			expect(heading(view).classes()).toContain('text-ink-gray-6')
			expect(way.attributes('title')).toBe('Start this section')
			const [hint] = ids(way, 'aria-describedby')
			expect(view.get(`#${hint}`).text()).toBe('Start this section')
			// No questions, no lesson, no chip: the heading alone.
			expect(view.find('.doc-answer-box').exists()).toBe(false)
			expect(view.findComponent(RouterLinkStub).exists()).toBe(false)
			expect(view.text()).not.toContain('empty')
		})

		it('shows the next section’s questions at once, the first asking', () => {
			const { view } = section('deal', { next: true })
			expect(folded(view).exists()).toBe(false)
			expect(heading(view).classes()).toContain('text-ink-gray-6')
			const owner = view.get(`#${answerBoxId(OWNER)} button`)
			expect(owner.get('.doc-answer-question').text()).toBe('Кто отвечает')
			expect(view.findAll('.doc-record-chip').map((b) => b.text())).toEqual([
				'Вид сбоя',
				'Причина',
			])
			// Nothing opens by itself: the student starts where they choose.
			expect(view.find('textarea').exists()).toBe(false)
			expect(view.text()).not.toContain('Start')
		})

		it('shows the next «many» with nothing written, and «Add record»', () => {
			const { view } = section('handoffs', { next: true })
			expect(folded(view).exists()).toBe(false)
			expect(view.text()).toContain('Nothing is written here yet.')
			expect(view.text()).toContain('Add record')
		})

		it('opens a folded «one» on its heading, its first question open', async () => {
			const { view } = section('deal')
			await folded(view).trigger('click')
			await flushPromises()
			expect(editor.editing.value).toBe(answerId('deal', ONE_RECORD, 'owner'))
			expect(document.activeElement).toBe(view.get('textarea').element)
			expect(folded(view).exists()).toBe(false)
			expect(view.findAll('.doc-record-chip').map((b) => b.text())).toEqual([
				'Вид сбоя',
				'Причина',
			])
		})

		it('starts a folded «many» with a record, its first question open', async () => {
			const { view } = section('handoffs')
			await folded(view).trigger('click')
			await flushPromises()
			expect(api.addRow).toHaveBeenCalledWith('handoffs', {})
			expect(editor.editing.value).toBe(answerId('handoffs', 'N1', 'who'))
			expect(document.activeElement).toBe(view.get('textarea').element)
			// Blank, the row leaves the section empty; it stays open all the same.
			expect(folded(view).exists()).toBe(false)
			expect(cards(view)).toHaveLength(1)
		})

		it('opens the first question always required, not the first one', async () => {
			withSections(
				blankHandoffs(),
				deal({}),
				{
					...blankDeal(),
					key: 'later',
					columns: [
						{ key: 'kind', title: 'Вид сбоя', required: false },
						{ key: 'owner', title: 'Кто отвечает', required: true },
					],
				}
			)
			const { view } = section('later')
			await folded(view).trigger('click')
			await flushPromises()
			expect(editor.editing.value).toBe(answerId('later', ONE_RECORD, 'owner'))
		})

		it('is folded again in another document with the same section', async () => {
			withSections(handoffs(), blankDeal())
			const { view } = section('handoffs')
			expect(folded(view).exists()).toBe(false)
			// The page opens another document: no remount, the same keys.
			api.showsOpened.value = false
			withSections(blankHandoffs(), blankDeal())
			api.showsOpened.value = true
			await flushPromises()
			expect(folded(view).exists()).toBe(true)
		})

		it('starts a «many» on the blank row it has rather than another', async () => {
			withSections({ ...blankHandoffs(), items: [{ id: 'A3' }] }, blankDeal())
			const { view } = section('handoffs')
			await folded(view).trigger('click')
			await flushPromises()
			expect(api.addRow).not.toHaveBeenCalled()
			expect(editor.editing.value).toBe(answerId('handoffs', 'A3', 'who'))
		})

		it('shows an answer of its opened from elsewhere', async () => {
			const { view } = section('deal')
			// An undo, after the switch went off, opens the answer again.
			editor.open(OWNER)
			await flushPromises()
			expect(folded(view).exists()).toBe(false)
			expect(view.find('textarea').exists()).toBe(true)
		})

		it('stays folded when the editor keeps another answer open', async () => {
			withSections(blankHandoffs(), blankDeal(), {
				...handoffs(),
				key: 'other',
			})
			inConflict('other', 'A1', 'note')
			await flushPromises()
			expect(editor.conflict.value).toBe('Агент')
			const { view } = section('deal')
			await folded(view).trigger('click')
			await flushPromises()
			expect(folded(view).exists()).toBe(true)
		})

		it('adds no row to start while another answer is in conflict', async () => {
			withSections(blankHandoffs(), { ...handoffs(), key: 'other' })
			inConflict('other', 'A1', 'note')
			await flushPromises()
			expect(editor.conflict.value).toBe('Агент')
			const { view } = section('handoffs')
			section('other')
			const way = folded(view)
			;(way.element as HTMLElement).focus()
			await way.trigger('click')
			await flushPromises()
			expect(api.addRow).not.toHaveBeenCalled()
			expect(folded(view).exists()).toBe(true)
			expect(document.activeElement).toBe(
				document.getElementById(answerFieldId(answerId('other', 'A1', 'note')))
			)
		})

		it('opens no answer to start while another is in conflict, the focus on it', async () => {
			withSections(blankDeal(), { ...handoffs(), key: 'other' })
			inConflict('other', 'A1', 'note')
			await flushPromises()
			section('other')
			const { view } = section('deal')
			const way = folded(view)
			;(way.element as HTMLElement).focus()
			await way.trigger('click')
			await flushPromises()
			expect(folded(view).exists()).toBe(true)
			expect(document.activeElement).toBe(
				document.getElementById(answerFieldId(answerId('other', 'A1', 'note')))
			)
		})

		it('keeps the focus as it folds or opens under the student', async () => {
			const next = ref(true)
			const Host = defineComponent({
				setup: () => () =>
					h(DocSection, {
						block: api.document.value!.blocks[1],
						number: 2,
						place: PLACE,
						next: next.value,
						editor,
						api,
					}),
			})
			const view = mount(Host, {
				attachTo: document.body,
				global: { mocks: { __ }, stubs: { 'router-link': RouterLinkStub } },
			})
			mounted.push(view)
			;(view.get(`#${answerBoxId(OWNER)} button`).element as HTMLElement).focus()
			// The agent wrote further on: this one is no longer the next.
			next.value = false
			await flushPromises()
			expect(document.activeElement).toBe(folded(view).element)
			// And its turn again: the focus goes to its first answer.
			next.value = true
			await flushPromises()
			expect(document.activeElement).toBe(
				view.get(`#${answerBoxId(OWNER)} button`).element
			)
		})

		it('stays folded when the row could not be added', async () => {
			api.addRow.mockResolvedValue(null)
			const { view } = section('handoffs')
			await folded(view).trigger('click')
			await flushPromises()
			expect(folded(view).exists()).toBe(true)
			expect(editor.editing.value).toBe(null)
		})
	})

	// learning-services#961: a request with the place's address, copied for
	// the chat, from the section's heading and from each card's title.
	describe('asking the agent', () => {
		const asks = (view: VueWrapper) =>
			view
				.findAll('button')
				.filter((b) =>
					(b.attributes('aria-label') ?? '').startsWith('Ask the agent')
				)
		const copying = () => {
			const writeText = vi.fn(async () => {})
			vi.stubGlobal('navigator', { clipboard: { writeText } })
			return writeText
		}

		it('asks about the section from its heading, named for what it asks', async () => {
			const writeText = copying()
			const { view } = section('deal')
			const [ask] = asks(view)
			expect(ask.attributes('aria-label')).toBe(
				'Ask the agent about the section “Договорённость”'
			)
			// The words show beside the sign from a tablet up; the name is
			// the sign's on a phone.
			expect(ask.text()).toBe('Ask the agent')
			expect(ask.element.closest('h2')).toBeNull()
			await ask.trigger('click')
			await flushPromises()
			expect(writeText).toHaveBeenCalledWith(
				askRequest(PLACE, {
					section: { key: 'deal', title: 'Договорённость' },
				})
			)
			expect(toast.success).toHaveBeenCalledWith(
				'Request copied. Paste it into the chat with your agent.'
			)
		})

		it('has no request of its own for a «one»’s answers', () => {
			expect(asks(section('deal').view)).toHaveLength(1)
		})

		it('asks about a record from its card’s title, with its id', async () => {
			const writeText = copying()
			const { view } = section('handoffs')
			const names = asks(view).map((b) => b.attributes('aria-label'))
			expect(names).toEqual([
				'Ask the agent about the section “Передачи и сбои”',
				'Ask the agent about the record “Марина”',
				'Ask the agent about the record “Олег”',
				'Ask the agent about the record “Untitled”',
			])
			const oleg = asks(view)[2]
			// Beside the title, not in its button: the card does not open.
			expect(oleg.element.closest('h3')).toBeNull()
			const toggle = view.findAll('h3 > button')[1]
			expect(toggle.attributes('aria-expanded')).toBe('false')
			await oleg.trigger('click')
			await flushPromises()
			expect(toggle.attributes('aria-expanded')).toBe('false')
			expect(writeText).toHaveBeenCalledWith(
				askRequest(PLACE, {
					section: { key: 'handoffs', title: 'Передачи и сбои' },
					record: { id: 'A2', title: 'Олег' },
				})
			)
		})

		it('gives the request to read when it cannot copy', async () => {
			vi.stubGlobal('navigator', {})
			const { view } = section('handoffs')
			await asks(view)[1].trigger('click')
			await flushPromises()
			const [message] = toast.error.mock.calls[0]
			expect(message.children).toBe(
				`Could not copy. Tell your agent: “${askRequest(PLACE, {
					section: { key: 'handoffs', title: 'Передачи и сбои' },
					record: { id: 'A1', title: 'Марина' },
				})}”`
			)
		})
	})

	describe('after a deletion', () => {
		const titled = (view: VueWrapper, title: string) =>
			cards(view).find((b) => b.text() === title)!

		it('hands the deleted record over with its section and a way back', async () => {
			const { view, removed } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			await button(first, 'Delete record').trigger('click')
			await flushPromises()
			const [entry] = removed.mock.calls[0]
			expect(entry.block).toBe('handoffs')
			expect(entry.title).toBe('Марина')
			await expect(entry.deleted).resolves.toBe(true)
			expect(typeof entry.restore).toBe('function')
		})

		it('moves the focus to the next card', async () => {
			const { view } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			await button(first, 'Delete record').trigger('click')
			await flushPromises()
			expect(document.activeElement).toBe(titled(view, 'Олег').element)
		})

		it('moves the focus to the card before when the last one goes', async () => {
			withSections({ ...handoffs(), items: handoffs().items.slice(0, 2) })
			const { view } = section('handoffs')
			await titled(view, 'Олег').trigger('click')
			const last = view.findAllComponents(DocRecord)[1]
			await button(last, 'Delete record').trigger('click')
			await flushPromises()
			expect(document.activeElement).toBe(titled(view, 'Марина').element)
		})

		it('moves the focus to «Add record» when no card is left', async () => {
			withSections({ ...handoffs(), items: [handoffs().items[0]] })
			const { view } = section('handoffs')
			await button(view, 'Delete record').trigger('click')
			await flushPromises()
			// Empty again, the section keeps its «Add record» in view rather
			// than going quiet under the student.
			expect(document.activeElement).toBe(button(view, 'Add record').element)
		})

		it('leaves the focus where the student moved it meanwhile', async () => {
			let done = (_answer: Write) => {}
			api.deleteRow.mockImplementation(
				(key: string, id: string) =>
					new Promise<Write>((resolve) => {
						done = (answer) => {
							withoutRow(key, id)
							resolve(answer)
						}
					})
			)
			const { view } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			await button(first, 'Delete record').trigger('click')
			await flushPromises()
			const elsewhere = titled(view, 'Untitled')
			;(elsewhere.element as HTMLElement).focus()
			done(taken)
			await flushPromises()
			expect(document.activeElement).toBe(elsewhere.element)
		})

		it('leaves the focus on a card the read back did not take away', async () => {
			api.deleteRow.mockResolvedValue(taken)
			const { view } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			const remove = button(first, 'Delete record')
			;(remove.element as HTMLElement).focus()
			await remove.trigger('click')
			await flushPromises()
			expect(document.activeElement).toBe(remove.element)
		})

		it('returns the record as a new row, the focus on its card', async () => {
			const { view, removed } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			await button(first, 'Delete record').trigger('click')
			await flushPromises()
			const [entry] = removed.mock.calls[0]
			await expect(entry.restore()).resolves.toBe(true)
			await flushPromises()
			expect(api.addRow).toHaveBeenCalledWith('handoffs', {
				who: 'Марина',
				what: 'Замеры',
				kind: 'Сбой',
				note: 'Звонит',
			})
			expect(document.activeElement).toBe(titled(view, 'Марина').element)
		})

		it('hands the focus on once a later read takes the card away', async () => {
			// The read back after the deletion failed: the card stays.
			api.deleteRow.mockResolvedValue(taken)
			const { view } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			const remove = button(first, 'Delete record')
			;(remove.element as HTMLElement).focus()
			await remove.trigger('click')
			await flushPromises()
			expect(document.activeElement).toBe(remove.element)
			withoutRow('handoffs', 'A1')
			await flushPromises()
			expect(document.activeElement).toBe(titled(view, 'Олег').element)
		})

		it('leaves the focus in an answer opened while the return was on its way', async () => {
			const { view, removed } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			await button(first, 'Delete record').trigger('click')
			await flushPromises()
			let land = () => {}
			api.addRow.mockImplementation(
				(key: string, values: Record<string, string>) =>
					new Promise((resolve) => (land = () => resolve(withRow(key, values))))
			)
			const returned = removed.mock.calls[0][0].restore()
			await flushPromises()
			editor.open(answerId('handoffs', 'A2', 'note'))
			await flushPromises()
			land()
			await expect(returned).resolves.toBe(true)
			await flushPromises()
			expect(editor.editing.value).toBe(answerId('handoffs', 'A2', 'note'))
			expect(document.activeElement).toBe(view.get('textarea').element)
		})

		it('focuses the returned card once a later read brings it', async () => {
			const { view, removed } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			await button(first, 'Delete record').trigger('click')
			await flushPromises()
			// Created, but the read back failed.
			api.addRow.mockResolvedValueOnce('N9')
			await expect(removed.mock.calls[0][0].restore()).resolves.toBe(true)
			await flushPromises()
			readLands({
				...handoffs(),
				items: [...handoffs().items.slice(1), { id: 'N9', who: 'Марина' }],
			})
			await flushPromises()
			expect(document.activeElement).toBe(titled(view, 'Марина').element)
		})

		it('focuses the returned card when «Return» came before the deletion ended', async () => {
			let done = (_answer: Write) => {}
			api.deleteRow.mockImplementation(
				(key: string, id: string) =>
					new Promise<Write>((resolve) => {
						done = (answer) => {
							withoutRow(key, id)
							resolve(answer)
						}
					})
			)
			const { view, removed } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			await button(first, 'Delete record').trigger('click')
			await flushPromises()
			// «Return» clicked; its toast goes with the click, and the focus.
			const returned = removed.mock.calls[0][0].restore()
			;(document.activeElement as HTMLElement | null)?.blur()
			done(taken)
			await expect(returned).resolves.toBe(true)
			await flushPromises()
			// Not the card after it: the deletion's handing on gives way.
			expect(document.activeElement).toBe(titled(view, 'Марина').element)
		})

		it('hands the focus on when «Return» clicked before the deletion ended fails', async () => {
			let done = (_answer: Write) => {}
			api.deleteRow.mockImplementation(
				(key: string, id: string) =>
					new Promise<Write>((resolve) => {
						done = (answer) => {
							withoutRow(key, id)
							resolve(answer)
						}
					})
			)
			api.addRow.mockResolvedValue(null)
			const { view, removed } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			await button(first, 'Delete record').trigger('click')
			await flushPromises()
			const returned = removed.mock.calls[0][0].restore()
			;(document.activeElement as HTMLElement | null)?.blur()
			done(taken)
			await expect(returned).resolves.toBe(false)
			await flushPromises()
			// No card came back: the card after the deleted one, as without
			// «Return».
			expect(document.activeElement).toBe(titled(view, 'Олег').element)
		})

		it('hands the focus on while the returned card waits for a read', async () => {
			let done = (_answer: Write) => {}
			api.deleteRow.mockImplementation(
				(key: string, id: string) =>
					new Promise<Write>((resolve) => {
						done = (answer) => {
							withoutRow(key, id)
							resolve(answer)
						}
					})
			)
			// Added, but its read back failed: no card yet.
			api.addRow.mockResolvedValue('N9')
			const { view, removed } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			await button(first, 'Delete record').trigger('click')
			await flushPromises()
			const returned = removed.mock.calls[0][0].restore()
			;(document.activeElement as HTMLElement | null)?.blur()
			done(taken)
			await expect(returned).resolves.toBe(true)
			await flushPromises()
			expect(document.activeElement).toBe(titled(view, 'Олег').element)
		})

		it('leaves alone an answer opened after «Return» was clicked', async () => {
			let done = (_answer: Write) => {}
			api.deleteRow.mockImplementation(
				(key: string, id: string) =>
					new Promise<Write>((resolve) => {
						done = (answer) => {
							withoutRow(key, id)
							resolve(answer)
						}
					})
			)
			const { view, removed } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			await button(first, 'Delete record').trigger('click')
			await flushPromises()
			// «Return» clicked while the deletion is still on its way.
			const returned = removed.mock.calls[0][0].restore()
			editor.open(answerId('handoffs', 'A2', 'note'))
			await flushPromises()
			done(taken)
			await expect(returned).resolves.toBe(true)
			await flushPromises()
			expect(editor.editing.value).toBe(answerId('handoffs', 'A2', 'note'))
			expect(document.activeElement).toBe(view.get('textarea').element)
		})

		it('returns it once for two calls', async () => {
			const { view, removed } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			await button(first, 'Delete record').trigger('click')
			await flushPromises()
			const [entry] = removed.mock.calls[0]
			await Promise.all([entry.restore(), entry.restore()])
			expect(api.addRow).toHaveBeenCalledTimes(1)
		})

		it('returns nothing the server did not delete', async () => {
			api.deleteRow.mockResolvedValue(null)
			const { view, removed } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			await button(first, 'Delete record').trigger('click')
			await flushPromises()
			await expect(removed.mock.calls[0][0].restore()).resolves.toBe(false)
			expect(api.addRow).not.toHaveBeenCalled()
		})

		it('returns nothing once another document opened', async () => {
			const { view, removed } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			await button(first, 'Delete record').trigger('click')
			await flushPromises()
			api.showsOpened.value = false
			api.showsOpened.value = true
			await expect(removed.mock.calls[0][0].restore()).resolves.toBe(false)
			expect(api.addRow).not.toHaveBeenCalled()
		})

		it('returns nothing once the section left the page', async () => {
			const { view, removed } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			await button(first, 'Delete record').trigger('click')
			await flushPromises()
			view.unmount()
			mounted.splice(mounted.indexOf(view), 1)
			await expect(removed.mock.calls[0][0].restore()).resolves.toBe(false)
			expect(api.addRow).not.toHaveBeenCalled()
		})

		it('says the return failed when the row could not be added', async () => {
			const { view, removed } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			await button(first, 'Delete record').trigger('click')
			await flushPromises()
			api.addRow.mockResolvedValue(null)
			await expect(removed.mock.calls[0][0].restore()).resolves.toBe(false)
		})

		it('tries again on the next call after the row was refused', async () => {
			const { view, removed } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			await button(first, 'Delete record').trigger('click')
			await flushPromises()
			const [entry] = removed.mock.calls[0]
			api.addRow.mockResolvedValueOnce(null)
			await expect(entry.restore()).resolves.toBe(false)
			expect(entry.retryable()).toBe(true)
			await expect(entry.restore()).resolves.toBe(true)
			expect(api.addRow).toHaveBeenCalledTimes(2)
		})

		it('has nothing to try again once the section left the page', async () => {
			const { view, removed } = section('handoffs')
			const first = view.findAllComponents(DocRecord)[0]
			await button(first, 'Delete record').trigger('click')
			await flushPromises()
			const [entry] = removed.mock.calls[0]
			api.addRow.mockResolvedValueOnce(null)
			await expect(entry.restore()).resolves.toBe(false)
			view.unmount()
			mounted.splice(mounted.indexOf(view), 1)
			expect(entry.retryable()).toBe(false)
		})
	})

	// learning-services#963: a long section has a search over its cards.
	describe('searching the records', () => {
		const NAMES = ['Марина', 'Олег', 'Семён', 'Нина', 'Пётр', 'Ольга']
		const long = (names = NAMES): ManyBlock => ({
			...handoffs(),
			items: names.map((who, i) => ({
				id: `A${i + 1}`,
				who,
				what: i === 1 ? 'Смета\nна кухню' : 'Замеры',
			})),
		})
		const input = (view: VueWrapper) =>
			view.find<HTMLInputElement>('input[type="search"]')
		const type = async (view: VueWrapper, text: string) => {
			await input(view).setValue(text)
			await flushPromises()
		}
		const titles = (view: VueWrapper) =>
			view
				.findAll<HTMLElement>('.doc-section-record')
				.filter((card) => !card.element.hidden)
				.map((card) => card.get('.doc-record-title').text())
		const found = (view: VueWrapper) => view.get('[aria-live="polite"]').text()

		beforeEach(() => withSections(long()))

		it('is offered from six records written, named with its section', async () => {
			const { view } = section('handoffs')
			const names = input(view)
				.attributes('aria-labelledby')!
				.split(' ')
				.map((id) => document.getElementById(id)?.textContent?.trim())
			expect(names).toEqual(['Find in records', '1 Передачи и сбои'])

			// A blank row, added and left, is not a record to search.
			const five = long(NAMES.slice(0, 5))
			withSections({ ...five, items: [...five.items, { id: 'A9' }] })
			await flushPromises()
			expect(input(view).exists()).toBe(false)
		})

		it('finds by any answer, whatever the case, the spaces and «ё»', async () => {
			const { view } = section('handoffs')
			expect(found(view)).toBe('')
			await type(view, '  семен ')
			expect(titles(view)).toEqual(['Семён'])
			expect(found(view)).toBe('1 record found')
			await type(view, 'ПЁТР')
			expect(titles(view)).toEqual(['Пётр'])
			// Not the title alone, and across a line break in the answer.
			await type(view, 'смета на')
			expect(titles(view)).toEqual(['Олег'])
			await type(view, 'ол')
			expect(titles(view)).toEqual(['Олег', 'Ольга'])
			expect(found(view)).toBe('2 records found')
			await type(view, '   ')
			expect(titles(view)).toEqual(NAMES)
			expect(found(view)).toBe('')
		})

		it('says on a collapsed card which answer it was found by', async () => {
			withSections({
				...long(),
				items: long().items.map((row, i) =>
					i === 1
						? { ...row, note: 'Раз в неделю <b>шлёт</b>\n\nОТЧЁТ о смете' }
						: row
				),
			})
			const { view } = section('handoffs')
			const card = view.findAll('.doc-section-record')[1]
			// The line under the title; the answers themselves are hidden.
			const line = () => card.find('p.line-clamp-2')
			const usual = line().text()
			expect(usual).toContain('Что передаёт: Смета')
			await type(view, 'отчет')
			expect(titles(view)).toEqual(['Олег'])
			// As it is written, not as it is compared; text, not markup.
			expect(line().text()).toBe(
				'Заметка: Раз в неделю <b>шлёт</b> ОТЧЁТ о смете'
			)
			// The title says why itself.
			await type(view, 'олег')
			expect(line().text()).toBe(usual)
			await type(view, '')
			expect(line().text()).toBe(usual)
			// Opened, the card shows its answers.
			await type(view, 'отчет')
			await card.get('h3 > button').trigger('click')
			expect(line().exists()).toBe(false)
		})

		it('says so when nothing is found, and clears by its button', async () => {
			const { view } = section('handoffs')
			await type(view, 'Юрий')
			expect(titles(view)).toEqual([])
			expect(found(view)).toBe('No records found')
			const clear = view.find('button[aria-label="Clear the search"]')
			expect(pressKeepsFocus(clear)).toBe(true)
			await clear.trigger('click')
			expect(titles(view)).toEqual(NAMES)
			expect(input(view).element.value).toBe('')
			expect(document.activeElement).toBe(input(view).element)
		})

		it('clears on Esc, and leaves Esc alone with nothing to clear', async () => {
			const { view } = section('handoffs')
			await type(view, 'Олег')
			const held = await key(input(view).element, {
				key: 'Escape',
				isComposing: true,
			})
			expect(held.defaultPrevented).toBe(false)
			expect(titles(view)).toEqual(['Олег'])
			const esc = await key(input(view).element, { key: 'Escape' })
			expect(esc.defaultPrevented).toBe(true)
			expect(titles(view)).toEqual(NAMES)
			const again = await key(input(view).element, { key: 'Escape' })
			expect(again.defaultPrevented).toBe(false)
		})

		it('hides no record whose answer is open, saving or refused', async () => {
			let land = (_: Write) => {}
			optimisticCells(() => new Promise<Write>((resolve) => (land = resolve)))
			const { view } = section('handoffs')
			editor.open(answerId('handoffs', 'A1', 'what'))
			await flushPromises()
			await type(view, 'Олег')
			expect(titles(view)).toEqual(['Марина', 'Олег'])
			// Only what matches is counted.
			expect(found(view)).toBe('1 record found')
			editor.draft.value = 'Чертёж'
			void editor.save()
			await flushPromises()
			expect(editor.editing.value).toBeNull()
			await type(view, 'Нина')
			expect(titles(view)).toEqual(['Марина', 'Нина'])
			land(null)
			await flushPromises()
			await type(view, 'Ольга')
			expect(view.text()).toContain('Not saved. Your text is still here.')
			expect(titles(view)).toEqual(['Марина', 'Ольга'])
			await type(view, '')
			await type(view, 'Ольга')
			expect(titles(view)).toEqual(['Марина', 'Ольга'])
		})

		it('keeps a record found until the text changes, though its answer does', async () => {
			optimisticCells()
			const { view } = section('handoffs')
			await type(view, 'кухню')
			editor.open(answerId('handoffs', 'A2', 'what'))
			await flushPromises()
			editor.draft.value = 'Замеры'
			await editor.save()
			await flushPromises()
			expect(titles(view)).toEqual(['Олег'])
			await type(view, 'кухн')
			expect(titles(view)).toEqual([])
		})

		it('shows a record opened from elsewhere, the focus in its field', async () => {
			const { view } = section('handoffs')
			await type(view, 'Олег')
			;(document.activeElement as HTMLElement).blur()
			editor.open(answerId('handoffs', 'A4', 'note'))
			await flushPromises()
			expect(titles(view)).toEqual(['Олег', 'Нина'])
			expect(document.activeElement).toBe(field(view))
		})

		it('clears for a record the page leads to, if it is hidden', async () => {
			const { view } = section('handoffs')
			const card = view.getComponent(DocSection)
			const reveal = (id: string) =>
				(card.vm as unknown as { reveal(id: string): boolean }).reveal(id)
			await type(view, 'Олег')
			expect(reveal('A2')).toBe(true)
			await flushPromises()
			expect(titles(view)).toEqual(['Олег'])
			expect(reveal('A4')).toBe(true)
			await flushPromises()
			expect(titles(view)).toEqual(NAMES)
			expect(input(view).element.value).toBe('')
			expect(
				view.get('#record-handoffs-A4 h3 > button').attributes('aria-expanded')
			).toBe('true')
		})

		it('clears for a record added', async () => {
			const { view } = section('handoffs')
			await type(view, 'Олег')
			await button(view, 'Add record').trigger('click')
			await flushPromises()
			expect(titles(view)).toEqual([...NAMES, 'Untitled'])
			expect(document.activeElement).toBe(field(view))
		})

		it('keeps a step’s number, not its place among those found', async () => {
			withSections({ ...long(), chain: { who: 'what' } })
			const { view } = section('handoffs')
			await type(view, 'Ольга')
			const shown = view
				.findAll<HTMLElement>('.doc-section-record')
				.filter((card) => !card.element.hidden)
			expect(shown.map((c) => c.get('.doc-record-step').text())).toEqual([
				'Step 6',
			])
		})

		it('is empty again in another document', async () => {
			const { view } = section('handoffs')
			await type(view, 'Олег')
			api.showsOpened.value = false
			readLands(long())
			api.showsOpened.value = true
			await flushPromises()
			expect(input(view).element.value).toBe('')
			expect(titles(view)).toEqual(NAMES)
		})

		it('hands the focus on to the next card in sight after a deletion', async () => {
			const { view } = section('handoffs')
			await type(view, 'ол')
			for (const title of ['Олег', 'Ольга']) {
				const card = view
					.findAll('.doc-section-record')
					.find((c) => c.get('.doc-record-title').text() === title)!
				const name = card.get('h3 > button')
				if (name.attributes('aria-expanded') === 'false')
					await name.trigger('click')
				const gone = button(card, 'Delete record')
				;(gone.element as HTMLElement).focus()
				await gone.trigger('click')
				await flushPromises()
				// Ольга's card, then with none in sight «Add record».
				expect(document.activeElement?.textContent?.trim()).toBe(
					title === 'Олег' ? 'Ольга' : 'Add record'
				)
			}
		})

		it('shows a record returned though the text is not in it', async () => {
			withSections(long([...NAMES, 'Юрий']))
			const { view, removed } = section('handoffs')
			const card = view.get('#record-handoffs-A1')
			await card.get('h3 > button').trigger('click')
			await button(card, 'Delete record').trigger('click')
			await flushPromises()
			await type(view, 'Олег')
			expect(await removed.mock.calls[0][0].restore()).toBe(true)
			await flushPromises()
			expect(titles(view)).toEqual(['Олег', 'Марина'])
		})

		it('stays under six records while there is a text in it or the focus', async () => {
			const { view } = section('handoffs')
			input(view).element.focus()
			await type(view, 'Олег')
			withSections(long(NAMES.slice(0, 4)))
			await flushPromises()
			expect(titles(view)).toEqual(['Олег'])
			await type(view, '')
			expect(input(view).exists()).toBe(true)
			input(view).element.blur()
			await flushPromises()
			expect(input(view).exists()).toBe(false)
			expect(titles(view)).toEqual(NAMES.slice(0, 4))
		})
	})

	describe('groups and steps', () => {
		const groupedDeal = () => ({
			...deal({ owner: 'Марина', kind: 'Сбой', cause: 'Нет шаблона' }),
			columns: deal({}).columns.map((c, i) => ({
				...c,
				group: i === 0 ? 'Договорённость' : 'Сбой',
			})),
		})
		const chained = (): ManyBlock => ({ ...handoffs(), chain: { who: 'what' } })
		const steps = (view: VueWrapper) =>
			view.findAll('.doc-record-step').map((s) => s.text())

		it('heads a «one»’s groups in h3, under the section’s h2', () => {
			withSections(groupedDeal())
			const { view } = section('deal')
			expect(view.findAll('h3').map((h) => h.text())).toEqual([
				'Договорённость',
				'Сбой',
			])
			expect(view.findAll('h4')).toHaveLength(0)
		})

		it('heads no group in a «one» whose answers there are all hidden', () => {
			withSections({
				...groupedDeal(),
				values: { owner: 'Марина', kind: '', cause: '' },
			})
			const { view } = section('deal')
			expect(view.findAll('h3').map((h) => h.text())).toEqual([
				'Договорённость',
			])
		})

		it('numbers a chain’s cards in their order, as records come and go', async () => {
			withSections(chained())
			const { view } = section('handoffs')
			expect(steps(view)).toEqual(['Step 1', 'Step 2', 'Step 3'])
			// The cards say it alone: no strip of links over them.
			expect(view.find('nav').exists()).toBe(false)
			expect(view.find('a[href^="#record-"]').exists()).toBe(false)
			withRow('handoffs', { who: 'Нина', what: 'Счёт' })
			await flushPromises()
			expect(steps(view)).toEqual(['Step 1', 'Step 2', 'Step 3', 'Step 4'])
			withoutRow('handoffs', 'A1')
			await flushPromises()
			expect(steps(view)).toEqual(['Step 1', 'Step 2', 'Step 3'])
		})

		it('has no steps in a section the course does not mark', () => {
			const { view } = section('handoffs')
			expect(steps(view)).toEqual([])
			expect(view.findAll('h4')).toHaveLength(0)
		})
	})
})

/** An `IntersectionObserver` the test drives: it says what is in view. */
function fakeObserver() {
	const observers: Observer[] = []
	class Observer {
		targets: Element[] = []
		constructor(
			public callback: IntersectionObserverCallback,
			public options: IntersectionObserverInit = {}
		) {
			observers.push(this)
		}
		observe(el: Element) {
			this.targets.push(el)
		}
		unobserve() {}
		disconnect() {
			this.targets = []
		}
		fire(entry: (target: Element) => Partial<IntersectionObserverEntry>) {
			this.callback(
				this.targets.map(
					(target) =>
						({ target, ...entry(target) } as IntersectionObserverEntry)
				),
				this as unknown as IntersectionObserver
			)
		}
	}
	vi.stubGlobal('IntersectionObserver', Observer)
	// The band across the screen: the one with no thresholds of its own.
	const band = () =>
		[...observers].reverse().find((o) => o.options.threshold === undefined)
	const tail = () =>
		[...observers].reverse().find((o) => o.options.threshold !== undefined)
	return {
		/** Sections now in the band, by key; the rest are out of it. */
		inView(...keys: string[]) {
			band()!.fire((target) => ({
				isIntersecting: keys.includes(target.id.slice('section-'.length)),
			}))
		},
		/** The last section in sight whole, or not. */
		lastWhole(whole: boolean) {
			tail()!.fire(() => ({
				isIntersecting: whole,
				intersectionRatio: whole ? 1 : 0.5,
			}))
		},
		watched: () => band()?.targets ?? [],
		watchedTail: () => tail()?.targets ?? [],
	}
}

/**
 * The outline beside the document's sections, as the page lays them out:
 * inside `#app`, the header's button opening it below 900px.
 */
function outlinePage(
	currentLesson: string | null = null,
	opened = false,
	lessons?: Record<string, { number: number; title: string }>
) {
	const open = ref(opened)
	const opener = ref<HTMLElement | null>(null)
	const onUpdate = vi.fn((value: boolean) => (open.value = value))
	const drawer = useContentsDrawer()
	const Host = defineComponent({
		setup: () => () => {
			const doc = api.document.value!
			return h('div', [
				drawer.value
					? h(
							'button',
							{
								ref: opener,
								type: 'button',
								class: 'page-opener',
								'aria-controls': DOC_OUTLINE_PANEL_ID,
								'aria-expanded': String(open.value),
								onClick: () => (open.value = true),
							},
							'Contents'
					  )
					: null,
				h(DocOutline, {
					blocks: doc.blocks,
					currentLesson,
					lessons,
					opener: opener.value,
					open: open.value,
					'onUpdate:open': onUpdate,
				}),
				...doc.blocks.map((block) =>
					h('section', { key: block.key, id: `section-${block.key}` }, [
						h('h2', block.title),
					])
				),
			])
		},
	})
	const app = document.createElement('div')
	app.id = 'app'
	document.body.append(app)
	const view = mount(Host, { attachTo: app, global: { mocks: { __ } } })
	mounted.push(view)
	return Object.assign(view, { open, onUpdate })
}

// learning-services#975: on a wide sheet a section's records are a table.
describe('DocSection as a table', () => {
	const at = (row: string, column: string) =>
		answerId('handoffs', row, column)
	const cell = (view: VueWrapper, row: string, column: string) =>
		view.get(`#${answerBoxId(at(row, column))}`)
	const rows = (view: VueWrapper) => view.findAll('tbody > tr')
	const heads = (view: VueWrapper) =>
		view.findAll('thead th').map((th) => th.text())
	/** Rendered once the section has read its width. */
	async function wide(...args: Parameters<typeof section>) {
		const shown = section(...args)
		await flushPromises()
		return shown
	}
	let width: ReturnType<typeof vi.spyOn>

	beforeEach(() => {
		width = vi.spyOn(Element.prototype, 'clientWidth', 'get')
		width.mockReturnValue(760)
		withSections(handoffs(), deal({ owner: 'Марина', kind: 'Сбой', cause: '' }))
	})

	it('gives each record a row and each question a column', async () => {
		const { view } = await wide('handoffs')
		expect(rows(view)).toHaveLength(3)
		expect(view.find('h3').exists()).toBe(false)
		expect(heads(view)).toHaveLength(HANDOFF_COLUMNS.length + 1)
		expect(rows(view)[0].attributes('id')).toBe(recordAnchor('handoffs', 'A1'))
		// The heading names the answer: the cell shows its text alone.
		expect(cell(view, 'A1', 'who').find('.doc-answer-runin').exists()).toBe(
			false
		)
	})

	it('keeps cards on a narrow sheet, and answers of a «one» as they are', async () => {
		width.mockReturnValue(639)
		expect((await wide('handoffs')).view.find('table').exists()).toBe(false)
		width.mockReturnValue(760)
		expect((await wide('deal')).view.find('table').exists()).toBe(false)
	})

	it('has no table over no records', async () => {
		withSections(blankHandoffs())
		const { view } = await wide('handoffs', { next: true })
		expect(view.find('table').exists()).toBe(false)
	})

	it('names an empty cell to a screen reader, its question a hint', async () => {
		const { view } = await wide('handoffs')
		const blank = cell(view, 'A2', 'note').get('button')
		expect(blank.classes()).toContain('is-blank')
		expect(blank.attributes('title')).toBe(HANDOFF_COLUMNS[4].title)
		expect(view.find('.doc-answer-question').exists()).toBe(false)
		expect(view.find('.doc-record-chip').exists()).toBe(false)
	})

	it('asks in every empty cell with the hints on', async () => {
		const { view } = await wide('handoffs', { hints: true })
		expect(cell(view, 'A3', 'who').find('.doc-answer-question').exists()).toBe(
			true
		)
		expect(view.find('.is-blank').exists()).toBe(false)
		// The column's heading has the label already: read out, not shown twice.
		expect(cell(view, 'A2', 'what').text()).toContain('Смета')
		expect(cell(view, 'A3', 'what').get('.sr-only').text()).toBe(
			'Что передаёт.'
		)
	})

	it('goes on to the next answer of the row on Enter, saving this one', async () => {
		optimisticCells()
		const { view } = await wide('handoffs')
		await cell(view, 'A2', 'who').get('button').trigger('click')
		await view.get('textarea').setValue('Олег и Ира')
		await key(field(view), { key: 'Enter' })
		await flushPromises()
		expect(editor.editing.value).toBe(at('A2', 'what'))
		expect(document.activeElement).toBe(field(view))
		expect(api.setCell).toHaveBeenCalledWith(
			'handoffs',
			expect.objectContaining({ id: 'A2' }),
			'who',
			'Олег и Ира'
		)
	})

	it('saves and closes on Enter in the last answer, the focus back on it', async () => {
		optimisticCells()
		const { view } = await wide('handoffs')
		await cell(view, 'A2', 'note').get('button').trigger('click')
		await view.get('textarea').setValue('Пишет')
		await key(field(view), { key: 'Enter' })
		await flushPromises()
		expect(editor.editing.value).toBeNull()
		expect(api.setCell).toHaveBeenCalledTimes(1)
		expect(document.activeElement).toBe(
			cell(view, 'A2', 'note').get('button').element
		)
	})

	it('leaves Shift+Enter and an input method their Enter', async () => {
		const { view } = await wide('handoffs')
		await cell(view, 'A2', 'who').get('button').trigger('click')
		await key(field(view), { key: 'Enter', shiftKey: true })
		await key(field(view), { key: 'Enter', isComposing: true })
		expect(editor.editing.value).toBe(at('A2', 'who'))
	})

	it('stays on an answer in conflict with the agent on Enter', async () => {
		const { view } = await wide('handoffs')
		inConflict('handoffs', 'A1', 'what')
		await flushPromises()
		await key(field(view), { key: 'Enter' })
		expect(editor.editing.value).toBe(at('A1', 'what'))
		expect(api.setCell).not.toHaveBeenCalled()
	})

	it('leaves Enter to a card, where it breaks the line', async () => {
		width.mockReturnValue(400)
		const { view } = await wide('handoffs')
		editor.open(at('A2', 'who'))
		await flushPromises()
		await key(field(view), { key: 'Enter' })
		expect(editor.editing.value).toBe(at('A2', 'who'))
	})

	it('adds a row and opens its first answer', async () => {
		const { view } = await wide('handoffs')
		await button(view, 'Add record').trigger('click')
		await flushPromises()
		expect(rows(view)).toHaveLength(4)
		expect(editor.editing.value).toBe(at('N1', 'who'))
		expect(document.activeElement).toBe(field(view))
	})

	it('deletes a row, hands the focus to the next one and returns it', async () => {
		const { view, removed } = await wide('handoffs')
		const bin = view.get('[aria-label="Delete the record “Марина”"]')
		;(bin.element as HTMLElement).focus()
		await bin.trigger('click')
		await flushPromises()
		expect(rows(view)).toHaveLength(2)
		expect(document.activeElement).toBe(
			cell(view, 'A2', 'who').get('button').element
		)
		expect(await removed.mock.calls[0][0].restore()).toBe(true)
		await flushPromises()
		expect(rows(view)).toHaveLength(3)
		expect(cell(view, 'N1', 'what').text()).toContain('Замеры')
	})

	describe('as the sheet narrows to cards', () => {
		const jsdomOwn = globalThis.ResizeObserver
		let report!: ResizeObserverCallback
		beforeEach(() => {
			globalThis.ResizeObserver = class {
				constructor(callback: ResizeObserverCallback) {
					report = callback
				}
				observe() {}
				unobserve() {}
				disconnect() {}
			} as unknown as typeof ResizeObserver
		})
		afterEach(() => {
			if (jsdomOwn) globalThis.ResizeObserver = jsdomOwn
			else Reflect.deleteProperty(globalThis, 'ResizeObserver')
		})
		async function resize(to: number) {
			report(
				[{ contentRect: { width: to } } as ResizeObserverEntry],
				{} as ResizeObserver
			)
			await flushPromises()
		}

		it('keeps an open answer and its draft', async () => {
			const { view } = await wide('handoffs')
			await cell(view, 'A2', 'who').get('button').trigger('click')
			await view.get('textarea').setValue('Черновик')
			await resize(400)
			expect(view.find('table').exists()).toBe(false)
			expect(field(view).value).toBe('Черновик')
			expect(document.activeElement).toBe(field(view))
		})

		it('keeps the focus on the answer, or on the title of its card', async () => {
			const { view } = await wide('handoffs')
			const focus = (el: Element) => (el as HTMLElement).focus()
			focus(cell(view, 'A3', 'who').get('button').element)
			await resize(400)
			expect(document.activeElement).toBe(
				cell(view, 'A3', 'who').get('button').element
			)
			await resize(760)
			focus(view.get('[aria-label="Delete the record “Олег”"]').element)
			await resize(400)
			expect(document.activeElement).toBe(
				view.get(`#${recordAnchor('handoffs', 'A2')} h3 > button`).element
			)
		})

		it('lets a deletion under way end first', async () => {
			let land!: (answer: Write) => void
			api.setCell.mockReturnValue(new Promise((done) => (land = done)))
			const { view } = await wide('handoffs')
			await cell(view, 'A2', 'who').get('button').trigger('click')
			await view.get('textarea').setValue('Ира')
			await view
				.get('[aria-label="Delete the record “Олег”"]')
				.trigger('click')
			await flushPromises()
			await resize(400)
			expect(view.find('table').exists()).toBe(true)
			expect(api.deleteRow).not.toHaveBeenCalled()
			land(taken)
			await flushPromises()
			expect(api.deleteRow).toHaveBeenCalledTimes(1)
			expect(view.find('table').exists()).toBe(false)
			expect(cards(view)).toHaveLength(2)
		})
	})
	const cards = (view: VueWrapper) => view.findAll('h3 > button')
})

describe('DocOutline', () => {
	beforeEach(() => {
		withSections(
			handoffs(),
			{ ...deal({ owner: 'Марина' }), filled: true },
			{ ...blankHandoffs(), key: 'later', title: 'Проверка', lesson: 'L9' }
		)
		// jsdom has none: one for these tests only, gone after them.
		Element.prototype.scrollIntoView = vi.fn()
	})

	afterEach(() => {
		delete (Element.prototype as Partial<Element>).scrollIntoView
		document.querySelectorAll('#app').forEach((app) => app.remove())
	})

	const outline = (view: VueWrapper) => view.getComponent(DocOutline)
	const links = (view: VueWrapper) => outline(view).findAll('a')
	const sectionLinks = (view: VueWrapper) =>
		links(view).filter((a) => a.attributes('href')!.startsWith('#section-'))
	const link = (view: VueWrapper, href: string) =>
		links(view).find((a) => a.attributes('href') === href)!

	it('lists the sections in the document’s order, each with its state', () => {
		const view = outlinePage()
		expect(outline(view).get('nav').attributes('aria-label')).toBe(
			'Document contents'
		)
		expect(sectionLinks(view).map((a) => a.attributes('href'))).toEqual([
			'#section-handoffs',
			'#section-deal',
			'#section-later',
		])
		expect(sectionLinks(view).map((a) => a.text())).toEqual([
			'1. Передачи и сбои, 2 records, draft',
			'2. Договорённость, 1 of 1, done',
			'3. Проверка, empty',
		])
		// «Done» is for a screen reader: in sight, the dot says it.
		const done = link(view, '#section-deal')
			.findAll('span')
			.find((span) => span.text() === ', done')!
		expect(done.classes()).toContain('sr-only')
	})

	it('marks the section of the lesson the student is on', () => {
		const view = outlinePage('L4')
		expect(link(view, '#section-deal').text()).toBe(
			'2. Договорённость, now, 1 of 1, done'
		)
	})

	// learning-services#975: the lesson is off the sheet; the contents say
	// which one fills a section not started, its title on hover.
	it('names the lesson that fills a section not started', () => {
		const view = outlinePage(null, false, {
			later: { number: 9, title: 'Проверить' },
			deal: { number: 4, title: 'Договориться' },
		})
		expect(link(view, '#section-later').text()).toBe('3. Проверка, lesson 9')
		expect(link(view, '#section-later').attributes('title')).toBe(
			'Lesson 9 · “Проверить”'
		)
		// Started, it says how much is written.
		expect(link(view, '#section-deal').text()).toBe(
			'2. Договорённость, 1 of 1, done'
		)
		expect(link(view, '#section-handoffs').attributes('title')).toBeUndefined()
	})

	it('lists no records under a section', () => {
		const view = outlinePage()
		expect(links(view)).toHaveLength(3)
		expect(outline(view).text()).not.toContain('Марина')
	})

	it('marks the section in view as the current one', async () => {
		const observer = fakeObserver()
		const view = outlinePage()
		expect(observer.watched().map((el) => el.id)).toEqual([
			'section-handoffs',
			'section-deal',
			'section-later',
		])
		const current = () =>
			sectionLinks(view)
				.filter((a) => a.attributes('aria-current') === 'location')
				.map((a) => a.attributes('href'))
		expect(current()).toEqual([])
		observer.inView('deal', 'later')
		await flushPromises()
		expect(current()).toEqual(['#section-deal'])
		// Scrolled into a gap between sections: the last one stays current.
		observer.inView()
		await flushPromises()
		expect(current()).toEqual(['#section-deal'])
	})

	it('marks a short last section current at the end of the page', async () => {
		const observer = fakeObserver()
		const view = outlinePage()
		expect(observer.watchedTail().map((el) => el.id)).toEqual(['section-later'])
		const current = () =>
			sectionLinks(view)
				.filter((a) => a.attributes('aria-current') === 'location')
				.map((a) => a.attributes('href'))
		// The section before still fills the band: the page cannot scroll the
		// last one up to it.
		observer.inView('deal')
		observer.lastWhole(true)
		await flushPromises()
		expect(current()).toEqual(['#section-later'])
		observer.lastWhole(false)
		await flushPromises()
		expect(current()).toEqual(['#section-deal'])
	})

	it('marks the section jumped to at once', async () => {
		fakeObserver()
		const view = outlinePage()
		await link(view, '#section-later').trigger('click')
		expect(link(view, '#section-later').attributes('aria-current')).toBe(
			'location'
		)
	})

	it('watches a section added after it mounted', async () => {
		const observer = fakeObserver()
		outlinePage()
		withSections(...api.document.value!.blocks, {
			...blankHandoffs(),
			key: 'extra',
			title: 'Ещё',
		})
		await flushPromises()
		expect(observer.watched().map((el) => el.id)).toContain('section-extra')
	})

	it('does without an IntersectionObserver', () => {
		vi.stubGlobal('IntersectionObserver', undefined)
		const view = outlinePage()
		expect(sectionLinks(view)).toHaveLength(3)
	})

	it('leaves a click with a modifier or another button to the browser', async () => {
		const view = outlinePage()
		const target = link(view, '#section-deal')
		for (const init of [
			{ ctrlKey: true },
			{ metaKey: true },
			{ shiftKey: true },
			{ button: 1 },
		]) {
			const event = new MouseEvent('click', {
				bubbles: true,
				cancelable: true,
				...init,
			})
			target.element.dispatchEvent(event)
			// A new tab or window gets the link; this page does not jump.
			expect(event.defaultPrevented).toBe(false)
		}
		expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
	})

	it('takes the reader and the focus to the section', async () => {
		const view = outlinePage()
		await link(view, '#section-deal').trigger('click')
		const target = document.getElementById('section-deal')!
		expect(target.scrollIntoView).toHaveBeenCalled()
		expect(document.activeElement).toBe(target)
		// Focusable for the jump only: a click inside the section later must
		// not focus the section itself.
		target.blur()
		expect(target.hasAttribute('tabindex')).toBe(false)
	})

	it('keeps the contents beside the document from 900px', async () => {
		screen.width = 900
		const view = outlinePage()
		expect(document.querySelector('[role="dialog"]')).toBe(null)
		expect(outline(view).get(`#${DOC_OUTLINE_PANEL_ID}`).exists()).toBe(true)
		expect(sectionLinks(view)).toHaveLength(3)
		// Not a modal: an `open` set by mistake leaves the app awake, and
		// is taken back, so the panel does not slide out as the window narrows.
		view.open.value = true
		await flushPromises()
		expect(document.getElementById('app')!.hasAttribute('inert')).toBe(false)
		expect(view.onUpdate).toHaveBeenLastCalledWith(false)
		screen.width = 899
		await flushPromises()
		expect(document.querySelector('[role="dialog"]')).toBe(null)
	})

	describe('below 900px', () => {
		// A tablet held upright, not only a phone (design §1).
		beforeEach(() => (screen.width = 899))

		const opener = (view: VueWrapper) => view.get('button.page-opener')
		// Out of the app, in <body>: the app goes inert behind it.
		const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')
		const inPanel = (href: string) =>
			dialog()!.querySelector<HTMLElement>(`a[href="${href}"]`)!
		const click = async (el: HTMLElement) => {
			el.click()
			await flushPromises()
		}
		/** Opened from the page's button, the focus on it first. */
		const openFrom = async (view: VueWrapper) => {
			;(opener(view).element as HTMLElement).focus()
			await opener(view).trigger('click')
			await flushPromises()
		}

		it('is a panel the page opens through its `open` model', async () => {
			const view = outlinePage()
			expect(dialog()).toBe(null)
			expect(opener(view).attributes('aria-controls')).toBe(
				DOC_OUTLINE_PANEL_ID
			)
			await openFrom(view)
			expect(dialog()!.id).toBe(DOC_OUTLINE_PANEL_ID)
			expect(dialog()!.getAttribute('aria-modal')).toBe('true')
			expect(opener(view).attributes('aria-expanded')).toBe('true')
			expect(dialog()!.querySelectorAll('a[href^="#section-"]')).toHaveLength(3)
		})

		it('takes the focus in as it opens, onto the current section', async () => {
			const observer = fakeObserver()
			const view = outlinePage()
			observer.inView('deal')
			await openFrom(view)
			expect(document.activeElement).toBe(inPanel('#section-deal'))
		})

		it('slides out on no narrowing after it mounted wide with `open` kept', async () => {
			screen.width = 1280
			const view = outlinePage(null, true)
			await flushPromises()
			expect(view.onUpdate).toHaveBeenLastCalledWith(false)
			screen.width = 899
			await flushPromises()
			expect(dialog()).toBe(null)
		})

		it('takes the focus in when the page mounts it open', async () => {
			const view = outlinePage(null, true)
			await flushPromises()
			expect(dialog()).not.toBe(null)
			expect(dialog()!.contains(document.activeElement)).toBe(true)
			expect(view.onUpdate).not.toHaveBeenCalled()
		})

		it('makes the app behind it inert while open', async () => {
			const view = outlinePage()
			const app = document.getElementById('app')!
			expect(app.hasAttribute('inert')).toBe(false)
			await openFrom(view)
			expect(app.hasAttribute('inert')).toBe(true)
			expect(app.contains(dialog())).toBe(false)
			view.open.value = false
			await flushPromises()
			expect(app.hasAttribute('inert')).toBe(false)
		})

		it('wakes the app when the page goes with the panel open', async () => {
			const view = outlinePage()
			await openFrom(view)
			view.unmount()
			mounted.splice(mounted.indexOf(view), 1)
			expect(document.getElementById('app')!.hasAttribute('inert')).toBe(false)
			expect(dialog()).toBe(null)
		})

		it('closes on Esc, the model told and the focus back on its opener', async () => {
			const view = outlinePage()
			await openFrom(view)
			await key(document.activeElement!, { key: 'Escape' })
			expect(view.onUpdate).toHaveBeenLastCalledWith(false)
			expect(dialog()).toBe(null)
			expect(document.activeElement).toBe(opener(view).element)
		})

		it('still closes on Esc with the focus lost to the page', async () => {
			const view = outlinePage()
			await openFrom(view)
			;(document.activeElement as HTMLElement).blur()
			await key(document.body, { key: 'Escape' })
			expect(dialog()).toBe(null)
			expect(document.activeElement).toBe(opener(view).element)
		})

		it('closes as the window widens past it, the app awake', async () => {
			const view = outlinePage()
			await openFrom(view)
			screen.width = 1024
			await flushPromises()
			expect(view.onUpdate).toHaveBeenLastCalledWith(false)
			expect(dialog()).toBe(null)
			expect(document.getElementById('app')!.hasAttribute('inert')).toBe(false)
			// Beside the document again, in the page.
			expect(sectionLinks(view)).toHaveLength(3)
		})

		it('gives the panel the focus when a read takes its link away', async () => {
			const view = outlinePage()
			await openFrom(view)
			inPanel('#section-later').focus()
			withSections(...api.document.value!.blocks.slice(0, 2))
			await flushPromises()
			expect(document.activeElement).toBe(dialog())
		})

		it('closes on its close button, the focus back on its opener', async () => {
			const view = outlinePage()
			await openFrom(view)
			await click(
				dialog()!.querySelector<HTMLElement>(
					'button[aria-label="Close contents"]'
				)!
			)
			expect(view.onUpdate).toHaveBeenLastCalledWith(false)
			expect(dialog()).toBe(null)
			expect(document.activeElement).toBe(opener(view).element)
		})

		it('closes as a section is chosen, the focus on that section', async () => {
			const view = outlinePage()
			await openFrom(view)
			await click(inPanel('#section-later'))
			expect(dialog()).toBe(null)
			expect(document.activeElement).toBe(
				document.getElementById('section-later')
			)
		})

		it('keeps Tab inside the open panel', async () => {
			const view = outlinePage()
			await openFrom(view)
			const inside = [
				...dialog()!.querySelectorAll<HTMLElement>('a[href], button'),
			]
			const last = inside[inside.length - 1]
			last.focus()
			const event = await key(last, { key: 'Tab' })
			expect(event.defaultPrevented).toBe(true)
			expect(document.activeElement).toBe(inside[0])
			await key(inside[0], { key: 'Tab', shiftKey: true })
			expect(document.activeElement).toBe(last)
		})
	})
})
