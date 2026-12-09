import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	defineComponent,
	effectScope,
	h,
	ref,
	watch,
	type EffectScope,
} from 'vue'
import {
	flushPromises,
	mount,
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
import { ONE_RECORD, recordsOf } from '@/utils/documentView'
import {
	answerId,
	useAnswerEditor,
	type AnswerApi,
	type AnswerEditor,
} from '@/composables/useAnswerEditor'
import DocAnswer from '@/components/Documents/DocAnswer.vue'
import DocRecord from '@/components/Documents/DocRecord.vue'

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
	deleteRow: ReturnType<typeof vi.fn>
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
		deleteRow: vi.fn(async (key: string, id: string) => withoutRow(key, id)),
	}
	editor = scope.run(() => useAnswerEditor(api as unknown as AnswerApi))!
})

afterEach(() => {
	for (const view of mounted.splice(0)) view.unmount()
	scope.stop()
	vi.restoreAllMocks()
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
		showEmpty: boolean
		isNew: boolean
	}> = {}
) {
	const id = props.id ?? OWNER
	const discarded = vi.fn()
	const Host = defineComponent({
		setup: () => () =>
			h(DocAnswer, {
				id,
				label: LABEL[id],
				required: true,
				condition: null,
				showEmpty: false,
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

/** The answer itself: the button its question names or describes. */
function answerButton(view: VueWrapper, id = OWNER) {
	const label = labelOf(view, id).attributes('id')!
	const found = view
		.findAll('button')
		.find(
			(b) =>
				ids(b, 'aria-describedby').includes(label) ||
				ids(b, 'aria-labelledby').includes(label)
		)
	if (!found) throw new Error('no answer button')
	return found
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
	it('reads as a button with the answer, described by its question', () => {
		const { view } = answer()
		const label = labelOf(view)
		const button = answerButton(view)
		expect(label.attributes('id')).toBeTruthy()
		expect(button.attributes('aria-describedby')).toBe(label.attributes('id'))
		const text = button.findAll('span').find((s) => s.text() !== '')!
		expect(text.text()).toBe('Марина\nи Олег')
		expect(text.classes()).toContain('whitespace-pre-line')
		const icon = button.findAll('span').find((s) => s.text() === '')!
		expect(icon.attributes('aria-hidden')).toBe('true')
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

	it('takes the focus when it mounts already open', async () => {
		// A card opened from the gaps panel mounts with its answer open.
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
			showEmpty: true,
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
		const { view: cause } = answer({ id: CAUSE, showEmpty: true })
		const { view: owner } = answer()
		await openAnswer(owner)
		expect(document.activeElement).toBe(field(owner))
		// The page opens it: an undo, a link from the gaps panel.
		editor.open(CAUSE)
		await flushPromises()
		expect(editor.editing.value).toBe(CAUSE)
		expect(document.activeElement).toBe(field(cause))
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
		const { view: cause } = answer({ id: CAUSE, showEmpty: true })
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
		expect(answerButton(view).text()).toBe('Анна')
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
		expect(answerButton(view).text()).toContain('Олег')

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
		expect(answerButton(view).text()).toBe('Олег')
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
		const { view } = answer({ showEmpty: true })
		;(answerButton(view).element as HTMLElement).focus()
		agentWrites({ owner: '' })
		await flushPromises()
		expect(answerButton(view).text()).toContain('Add an answer')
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

	it('names an empty required answer by what it shows, then its question', async () => {
		const { view } = answer({ id: CAUSE, showEmpty: true })
		const empty = answerButton(view, CAUSE)
		// The visible text starts the name (WCAG 2.5.3), so voice control finds
		// it; the question after it tells one empty answer from another in a
		// screen reader's list of buttons.
		expect(empty.attributes('aria-label')).toBeUndefined()
		expect(empty.text()).toBe('Add an answer· required')
		const [self, label] = ids(empty, 'aria-labelledby')
		expect(view.get(`#${self}`).element).toBe(empty.element)
		expect(view.get(`#${label}`).text()).toBe('Причина')
		await openAnswer(view, CAUSE)
		expect(editor.editing.value).toBe(CAUSE)
		expect(document.activeElement).toBe(field(view))
	})

	it('says why an answer is required by a condition, in the field too', async () => {
		const { view } = answer({
			id: CAUSE,
			showEmpty: true,
			condition: 'Вид сбоя',
		})
		expect(answerButton(view, CAUSE).text()).toContain(
			'· needed since “Вид сбоя” is filled'
		)
		await openAnswer(view, CAUSE)
		const note = view.get('textarea').attributes('aria-describedby')!
		expect(view.get(`#${note}`).text()).toBe(
			'needed since “Вид сбоя” is filled'
		)
	})

	it('marks nothing on an empty optional answer', () => {
		const { view } = answer({ id: CAUSE, showEmpty: true, required: false })
		const empty = answerButton(view, CAUSE)
		expect(empty.text()).toBe('Add an answer')
		expect(ids(empty, 'aria-labelledby')[1]).toBe(
			labelOf(view, CAUSE).attributes('id')
		)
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

/** A record as its section renders it, from the document as it stands. */
function record(
	id: string,
	props: Partial<{ block: string; showEmpty: boolean; alone: boolean }> = {}
) {
	const removed = vi.fn()
	const key = props.block ?? 'handoffs'
	const showEmpty = ref(props.showEmpty ?? false)
	const Host = defineComponent({
		setup: () => () => {
			const block = api.document.value!.blocks.find((b) => b.key === key)!
			const found = recordsOf(block).find((r) => r.id === id)
			return found
				? h(DocRecord, {
						block,
						record: found,
						showEmpty: showEmpty.value,
						alone: props.alone ?? false,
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
	return { view, removed, showEmpty }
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

	it('counts the gaps of a written row in a chip', () => {
		expect(record('A1').view.text()).toContain('unanswered: 1')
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

	it('marks an answer required by a condition that fired, and why', () => {
		expect(record('A1', { showEmpty: true }).view.text()).toContain(
			'· needed since “Вид сбоя” is filled'
		)
		// No failure named in A2: its cause is not required.
		const quiet = record('A2', { showEmpty: true, alone: true }).view
		expect(quiet.text()).toContain('Причина')
		expect(quiet.text()).not.toContain('needed since')
		expect(quiet.text()).not.toContain('· required')
	})

	it('shows a «one» section as its answers in a column, with no card', () => {
		const { view } = record(ONE_RECORD, { block: 'deal', showEmpty: true })
		expect(view.find('h3').exists()).toBe(false)
		expect(view.find('[aria-expanded]').exists()).toBe(false)
		expect(view.text()).not.toContain('Delete record')
		expect(paragraph(view, 'Кто отвечает')).toBeDefined()
		expect(view.text()).toContain('· needed since “Вид сбоя” is filled')
	})

	it('offers its first unanswered question while empty ones are hidden', async () => {
		const { view } = record('A1')
		const line = view
			.findAll('p')
			.find((p) => p.text().startsWith('1 question unanswered'))
		expect(line).toBeDefined()
		const answer = button(line!, 'Add an answer')
		expect(view.get(`#${answer.attributes('aria-describedby')}`).text()).toBe(
			'1 question unanswered'
		)
		// Named by its visible text, then the question and the record it opens
		// (WCAG 2.5.3): one «Answer» from another in a list of buttons.
		const name = ids(answer, 'aria-labelledby')
			.map((id) => view.get(`#${id}`).text())
			.join(' ')
		expect(name).toBe('Add an answer Причина — Марина')
		await answer.trigger('click')
		await flushPromises()
		expect(editor.editing.value).toBe(answerId('handoffs', 'A1', 'cause'))
		expect(document.activeElement).toBe(field(view))
	})

	it('takes the focus back to the line when that gap closes empty', async () => {
		const { view } = record('A1')
		await button(view, 'Add an answer').trigger('click')
		await flushPromises()
		await key(field(view), { key: 'Escape' })
		expect(editor.editing.value).toBeNull()
		expect(document.activeElement).toBe(button(view, 'Add an answer').element)
	})

	it('names a «one» section’s line by the section', () => {
		const { view } = record(ONE_RECORD, { block: 'deal' })
		const answer = button(view, 'Add an answer')
		const name = ids(answer, 'aria-labelledby')
			.map((id) => view.get(`#${id}`).text())
			.join(' ')
		expect(name).toBe('Add an answer Причина — Договорённость')
	})

	it('has no such line with empty answers shown, or with no gaps', () => {
		const shown = record('A1', { showEmpty: true }).view
		expect(shown.text()).not.toContain('question unanswered')
		const full = record('A2', { alone: true }).view
		expect(full.text()).not.toContain('question unanswered')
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

	it('shows the questions of a blank row with empty answers hidden', () => {
		const { view } = record('A3')
		const empties = view
			.findAll('button')
			.filter((b) => b.text().startsWith('Add an answer'))
		expect(empties).toHaveLength(HANDOFF_COLUMNS.length)
	})

	it('keeps a new row’s questions while it is filled, till it collapses', async () => {
		optimisticCells()
		const { view } = record('A3')
		const empties = () =>
			view.findAll('button').filter((b) => b.text().startsWith('Add an answer'))
		editor.open(answerId('handoffs', 'A3', 'who'))
		await flushPromises()
		editor.draft.value = 'Нина'
		await editor.save()
		await flushPromises()
		expect(empties()).toHaveLength(HANDOFF_COLUMNS.length - 1)
		await toggle(view).trigger('click')
		await toggle(view).trigger('click')
		expect(empties()).toHaveLength(0)
	})

	it('keeps no questions for a row emptied out of sight', async () => {
		const { view } = record('A2')
		const row = () =>
			(api.document.value!.blocks[0] as ManyBlock).items.find(
				(r) => r.id === 'A2'
			)!
		// The agent clears the collapsed row, then writes into it again.
		for (const key of ['who', 'what']) row()[key] = ''
		await flushPromises()
		row().who = 'Нина'
		await flushPromises()
		await toggle(view).trigger('click')
		const empties = view
			.findAll('button')
			.filter((b) => b.text().startsWith('Add an answer'))
		expect(empties).toHaveLength(0)
	})

	it('keeps them for a blank row opened again, as it is filled', async () => {
		optimisticCells()
		const { view } = record('A3')
		await toggle(view).trigger('click')
		await toggle(view).trigger('click')
		editor.open(answerId('handoffs', 'A3', 'who'))
		await flushPromises()
		editor.draft.value = 'Нина'
		await editor.save()
		await flushPromises()
		const empties = view
			.findAll('button')
			.filter((b) => b.text().startsWith('Add an answer'))
		expect(empties).toHaveLength(HANDOFF_COLUMNS.length - 1)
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
		const answer = view.findAll('button').find((b) => b.text() === 'Звонит')!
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

	it('hides a new row’s questions again when empty answers are switched', async () => {
		optimisticCells()
		const { view, showEmpty } = record('A3')
		const empties = () =>
			view.findAll('button').filter((b) => b.text().startsWith('Add an answer'))
		editor.open(answerId('handoffs', 'A3', 'who'))
		await flushPromises()
		editor.draft.value = 'Нина'
		await editor.save()
		await flushPromises()
		expect(empties()).toHaveLength(HANDOFF_COLUMNS.length - 1)
		showEmpty.value = true
		await flushPromises()
		showEmpty.value = false
		await flushPromises()
		expect(empties()).toHaveLength(0)
	})

	it('hides a new «one»’s questions once the student moves on', async () => {
		withSections(handoffs(), deal({ owner: '', kind: '', cause: '' }))
		api.setField.mockImplementation(
			async (_block: string, key: string, text: string) => {
				const one = api.document.value!.blocks[1] as OneBlock
				one.values = { ...one.values, [key]: text }
				return taken
			}
		)
		const { view } = record(ONE_RECORD, { block: 'deal' })
		const empties = () =>
			view.findAll('button').filter((b) => b.text().startsWith('Add an answer'))
		editor.open(answerId('deal', ONE_RECORD, 'owner'))
		await flushPromises()
		editor.draft.value = 'Нина'
		await editor.save()
		await flushPromises()
		expect(empties()).toHaveLength(2)
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		expect(empties()).toHaveLength(0)
	})

	it('keeps a blank «one»’s questions once it is started after all', async () => {
		withSections(handoffs(), deal({ owner: '', kind: '', cause: '' }))
		api.setField.mockImplementation(
			async (_block: string, key: string, text: string) => {
				const one = api.document.value!.blocks[1] as OneBlock
				one.values = { ...one.values, [key]: text }
				return taken
			}
		)
		const { view } = record(ONE_RECORD, { block: 'deal' })
		const empties = () =>
			view.findAll('button').filter((b) => b.text().startsWith('Add an answer'))
		// Elsewhere first, then back to start the section.
		editor.open(answerId('handoffs', 'A1', 'note'))
		await flushPromises()
		editor.open(answerId('deal', ONE_RECORD, 'owner'))
		await flushPromises()
		editor.draft.value = 'Нина'
		await editor.save()
		await flushPromises()
		expect(empties()).toHaveLength(2)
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
		const { view } = record('A1', { showEmpty: true })
		expect(view.findAll('h4').map((h) => h.text())).toEqual([
			'Передача',
			'Сбой',
		])
		withSections(grouped(() => 'Передача'))
		await flushPromises()
		expect(view.findAll('h4')).toHaveLength(0)
	})
})
