import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref, type EffectScope } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { DocumentData, OneBlock } from '@/utils/documentTable'
import { ONE_RECORD } from '@/utils/documentView'
import {
	answerId,
	useAnswerEditor,
	type AnswerApi,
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
let wrapper: VueWrapper | null = null

beforeEach(() => {
	vi.stubGlobal('__', __)
	scope = effectScope()
	api = {
		document: ref<DocumentData | null>(
			read({ owner: 'Марина\nи Олег', kind: 'Сбой', cause: '' })
		),
		showsOpened: ref(true),
		setField: vi.fn(async () => taken),
		setCell: vi.fn(async () => taken),
	}
})

afterEach(() => {
	wrapper?.unmount()
	wrapper = null
	scope.stop()
	document.body.innerHTML = ''
})

const stored = (key: string) =>
	String((api.document.value!.blocks[0] as OneBlock).values[key] ?? '')

function answer(
	props: Partial<{
		id: string
		label: string
		value: string
		required: boolean
		condition: string | null
		showEmpty: boolean
		isNew: boolean
	}> = {}
) {
	const editor = scope.run(() => useAnswerEditor(api as unknown as AnswerApi))!
	const id = props.id ?? OWNER
	wrapper = mount(DocAnswer, {
		props: {
			id,
			label: 'Кто отвечает',
			value: stored(id === CAUSE ? 'cause' : 'owner'),
			required: true,
			condition: null,
			showEmpty: false,
			isNew: false,
			editor,
			...props,
		},
		attachTo: document.body,
		global: { mocks: { __ } },
	})
	return { view: wrapper, editor }
}

const field = (view: VueWrapper) =>
	view.get('textarea').element as HTMLTextAreaElement

async function openAnswer(view: VueWrapper) {
	await view.get('button').trigger('click')
	await flushPromises()
}

describe('DocAnswer', () => {
	it('reads as a button with the answer, described by its question', () => {
		const { view } = answer()
		const button = view.get('button')
		const label = view.get('p')
		expect(label.text()).toBe('Кто отвечает')
		expect(label.attributes('id')).toBeTruthy()
		expect(button.attributes('aria-describedby')).toBe(label.attributes('id'))
		expect(button.text()).toContain('Марина\nи Олег')
		expect(button.find('.whitespace-pre-line').exists()).toBe(true)
		expect(button.get('.lucide-pencil').attributes('aria-hidden')).toBe('true')
	})

	it('opens the field on click, with the answer in it and the focus', async () => {
		const { view, editor } = answer()
		await openAnswer(view)
		expect(editor.editing.value).toBe(OWNER)
		expect(field(view).value).toBe('Марина\nи Олег')
		expect(document.activeElement).toBe(field(view))
		expect(view.text()).toContain('Save')
		expect(view.text()).toContain('Discard')
		expect(view.text()).toContain(
			'Saved when you leave the field · Ctrl+Enter to save'
		)
	})

	it('cancels on Esc, handing the page the undo when the text changed', async () => {
		const { view, editor } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		await view.get('textarea').trigger('keydown', { key: 'Escape' })
		await flushPromises()
		expect(editor.editing.value).toBeNull()
		expect(api.setField).not.toHaveBeenCalled()
		const [[handle]] = view.emitted('undo') as [[{ undo: () => boolean }]]
		// The focus goes back to the answer, not to the top of the page.
		expect(document.activeElement).toBe(view.get('button').element)
		expect(handle.undo()).toBe(true)
		await flushPromises()
		expect(field(view).value).toBe('Олег')
	})

	it('cancels an untouched answer with nothing to undo', async () => {
		const { view } = answer()
		await openAnswer(view)
		await view.get('textarea').trigger('keydown', { key: 'Escape' })
		expect(view.emitted('undo')).toBeUndefined()
	})

	it('saves on Ctrl+Enter and on Cmd+Enter', async () => {
		const { view } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		await view
			.get('textarea')
			.trigger('keydown', { key: 'Enter', ctrlKey: true })
		await flushPromises()
		expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
		expect(document.activeElement).toBe(view.get('button').element)

		await openAnswer(view)
		await view.get('textarea').setValue('Олег и Марина')
		await view
			.get('textarea')
			.trigger('keydown', { key: 'Enter', metaKey: true })
		await flushPromises()
		expect(api.setField).toHaveBeenLastCalledWith(
			'deal',
			'owner',
			'Олег и Марина'
		)
	})

	it('keeps a plain Enter as a line break', async () => {
		const { view, editor } = answer()
		await openAnswer(view)
		await view.get('textarea').trigger('keydown', { key: 'Enter' })
		expect(editor.editing.value).toBe(OWNER)
	})

	it('leaves Esc and Ctrl+Enter to an input method mid-word', async () => {
		const { view, editor } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		// Esc closes the candidate list there; the draft is not given up.
		await view
			.get('textarea')
			.trigger('keydown', { key: 'Escape', isComposing: true })
		await view
			.get('textarea')
			.trigger('keydown', { key: 'Enter', ctrlKey: true, isComposing: true })
		expect(editor.editing.value).toBe(OWNER)
		expect(view.emitted('undo')).toBeUndefined()
		expect(api.setField).not.toHaveBeenCalled()
	})

	it('saves when the focus leaves the field, and not for its own buttons', async () => {
		const { view, editor } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		const discard = view.findAll('button').find((b) => b.text() === 'Discard')!
		await view
			.get('textarea')
			.trigger('focusout', { relatedTarget: discard.element })
		expect(editor.editing.value).toBe(OWNER)
		expect(api.setField).not.toHaveBeenCalled()

		await view.get('textarea').trigger('focusout', { relatedTarget: null })
		await flushPromises()
		expect(editor.editing.value).toBeNull()
		expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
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
		const { view: owner, editor } = answer()
		const cause = mount(DocAnswer, {
			props: {
				id: CAUSE,
				label: 'Причина',
				value: '',
				required: true,
				condition: 'Вид сбоя',
				showEmpty: true,
				isNew: false,
				editor,
			},
			attachTo: document.body,
			global: { mocks: { __ } },
		})
		await openAnswer(owner)
		const closing = owner.get('textarea').element.parentElement!
		await cause.get('button').trigger('click')
		await flushPromises()
		expect(editor.editing.value).toBe(CAUSE)
		await cause.get('textarea').setValue('Нет чек-листа')
		// A browser fires one as the focused field leaves the page.
		closing.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
		await flushPromises()
		expect(editor.editing.value).toBe(CAUSE)
		expect(api.setField).not.toHaveBeenCalled()
		cause.unmount()
	})

	it('discards on «Discard» without the field saving first', async () => {
		const { view, editor } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		const discard = view.findAll('button').find((b) => b.text() === 'Discard')!
		// The mousedown would move the focus out of the field and save it.
		const press = new MouseEvent('mousedown', {
			bubbles: true,
			cancelable: true,
		})
		discard.element.dispatchEvent(press)
		expect(press.defaultPrevented).toBe(true)
		await discard.trigger('click')
		await flushPromises()
		expect(api.setField).not.toHaveBeenCalled()
		expect(editor.editing.value).toBeNull()
		expect(view.emitted('undo')).toHaveLength(1)
	})

	it('saves on «Save»', async () => {
		const { view } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		const save = view.findAll('button').find((b) => b.text() === 'Save')!
		const press = new MouseEvent('mousedown', {
			bubbles: true,
			cancelable: true,
		})
		save.element.dispatchEvent(press)
		expect(press.defaultPrevented).toBe(true)
		await save.trigger('click')
		await flushPromises()
		expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
	})

	it('shows the write in flight and does not reopen meanwhile', async () => {
		let land: (answer: Write) => void = () => {}
		api.setField.mockImplementation(
			() => new Promise<Write>((resolve) => (land = resolve))
		)
		const { view, editor } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		await view
			.get('textarea')
			.trigger('keydown', { key: 'Enter', ctrlKey: true })
		const button = view.get('button')
		expect(button.attributes('aria-disabled')).toBe('true')
		expect(button.text()).toContain('Saving…')
		await button.trigger('click')
		expect(editor.editing.value).toBeNull()
		expect(view.find('textarea').exists()).toBe(false)

		land(taken)
		await flushPromises()
		expect(view.get('button').attributes('aria-disabled')).toBeUndefined()
		expect(view.text()).not.toContain('Saving…')
	})

	it('offers both versions when the agent wrote meanwhile, and blur does not save', async () => {
		const { view, editor } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		api.document.value = read({ owner: 'Анна', kind: 'Сбой', cause: '' })
		await flushPromises()
		const alert = view.get('[role="alert"]')
		expect(alert.text()).toContain(
			'While you were writing, the agent changed this answer'
		)
		expect(alert.text()).toContain('Анна')
		const labels = alert.findAll('button').map((b) => b.text())
		expect(labels).toEqual(["Take the agent's version", 'Keep mine'])

		await view.get('textarea').trigger('focusout', { relatedTarget: null })
		await flushPromises()
		expect(api.setField).not.toHaveBeenCalled()
		expect(editor.editing.value).toBe(OWNER)

		const keep = alert.findAll('button')[1]
		const press = new MouseEvent('mousedown', {
			bubbles: true,
			cancelable: true,
		})
		keep.element.dispatchEvent(press)
		expect(press.defaultPrevented).toBe(true)
		await keep.trigger('click')
		await flushPromises()
		expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
		expect(editor.editing.value).toBeNull()
	})

	it('takes the agent version without writing', async () => {
		const { view, editor } = answer()
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		api.document.value = read({ owner: 'Анна', kind: 'Сбой', cause: '' })
		await flushPromises()
		await view.get('[role="alert"]').findAll('button')[0].trigger('click')
		await flushPromises()
		expect(api.setField).not.toHaveBeenCalled()
		expect(editor.editing.value).toBeNull()
	})

	it('keeps a refused text in place with «Try again»', async () => {
		api.setField.mockResolvedValueOnce(null)
		const { view, editor } = answer()
		const retry = vi.spyOn(editor, 'retry')
		await openAnswer(view)
		await view.get('textarea').setValue('Олег')
		await view
			.get('textarea')
			.trigger('keydown', { key: 'Enter', ctrlKey: true })
		await flushPromises()
		const alert = view.get('[role="alert"]')
		expect(alert.text()).toContain('Not saved. Your text is still here.')
		// The student's text, not the server's.
		expect(view.get('button').text()).toContain('Олег')
		;(alert.get('button').element as HTMLButtonElement).focus()
		await alert.get('button').trigger('click')
		await flushPromises()
		expect(retry).toHaveBeenCalledWith(OWNER)
		expect(api.setField).toHaveBeenCalledTimes(2)
		expect(view.find('[role="alert"]').exists()).toBe(false)
		// Its button is gone with it: the focus goes to the answer, not the page.
		expect(document.activeElement).toBe(view.get('button').element)
	})

	it('shows nothing for an empty answer unless asked', () => {
		const { view } = answer({ id: CAUSE, label: 'Причина', value: '' })
		expect(view.find('button').exists()).toBe(false)
		expect(view.find('p').exists()).toBe(false)
	})

	it('names the question of an empty required answer', async () => {
		const { view, editor } = answer({
			id: CAUSE,
			label: 'Причина',
			value: '',
			showEmpty: true,
		})
		const button = view.get('button')
		expect(button.text()).toContain('Add an answer')
		expect(button.attributes('aria-label')).toBe(
			'Answer the question “Причина”'
		)
		expect(button.text()).toContain('· required')
		// The note is in the button's name, not only on screen.
		const note = button.attributes('aria-describedby')!
		expect(view.get(`#${note}`).text()).toContain('required')
		await openAnswer(view)
		expect(editor.editing.value).toBe(CAUSE)
		expect(document.activeElement).toBe(field(view))
	})

	it('says why an answer is required by a condition', () => {
		const { view } = answer({
			id: CAUSE,
			label: 'Причина',
			value: '',
			showEmpty: true,
			condition: 'Вид сбоя',
		})
		expect(view.get('button').text()).toContain(
			'· needed since “Вид сбоя” is filled'
		)
	})

	it('marks nothing on an empty optional answer', () => {
		const { view } = answer({
			id: CAUSE,
			label: 'Причина',
			value: '',
			showEmpty: true,
			required: false,
		})
		const button = view.get('button')
		expect(button.text()).not.toContain('required')
		expect(button.attributes('aria-describedby')).toBeUndefined()
	})

	it('marks an answer new from the agent', () => {
		const { view } = answer({ isNew: true })
		expect(view.text()).toContain('new from the agent')
	})
})
