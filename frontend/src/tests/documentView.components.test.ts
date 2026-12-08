import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, effectScope, h, ref, type EffectScope } from 'vue'
import {
	flushPromises,
	mount,
	type DOMWrapper,
	type VueWrapper,
} from '@vue/test-utils'
import type { DocumentData, OneBlock } from '@/utils/documentTable'
import { ONE_RECORD } from '@/utils/documentView'
import {
	answerId,
	useAnswerEditor,
	type AnswerApi,
	type AnswerEditor,
} from '@/composables/useAnswerEditor'
import DocAnswer from '@/components/Documents/DocAnswer.vue'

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
}
let editor: AnswerEditor
const mounted: VueWrapper[] = []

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
