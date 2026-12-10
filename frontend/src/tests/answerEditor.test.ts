import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, type EffectScope } from 'vue'
import { flushPromises } from '@vue/test-utils'
import type { DocumentData, ManyBlock, OneBlock } from '@/utils/documentTable'
import { ONE_RECORD } from '@/utils/documentView'
import {
	answerFieldId,
	answerId,
	parseAnswerId,
	useAnswerEditor,
	type AnswerApi,
} from '@/composables/useAnswerEditor'

// learning-services#920: one answer of the document edits in place. The
// editor owns the open answer — its draft, the value it was opened on, the
// agent's text written meanwhile, the text a refused write left behind.

const handoffs = (items: ManyBlock['items']): ManyBlock => ({
	key: 'handoffs',
	title: 'Передачи и сбои',
	lesson: 'L3',
	rows: 'many',
	columns: [
		{ key: 'step', title: 'Передача', required: true },
		{ key: 'fix', title: 'Мера', required: true },
	],
	items,
})

const deal = (values: OneBlock['values']): OneBlock => ({
	key: 'deal',
	title: 'Договорённость',
	lesson: 'L4',
	rows: 'one',
	columns: [
		{ key: 'owner', title: 'Кто отвечает', required: true },
		{ key: 'with', title: 'С кем договорились', required: true },
	],
	values,
})

// A read of the document: a new object each time, as over the wire.
const read = (
	rows: ManyBlock['items'] = [
		{ id: 'A1', step: 'Замер → менеджер', fix: 'Чек-лист' },
		{ id: 'A2', step: 'Менеджер → цех', fix: '' },
	],
	values: OneBlock['values'] = { owner: 'Марина', with: '' }
): DocumentData => ({
	course: 'c',
	artifact: 'a',
	title: 'Документ',
	blocks: [handoffs(structuredClone(rows)), deal({ ...values })],
})

const STEP = answerId('handoffs', 'A1', 'step')
const FIX2 = answerId('handoffs', 'A2', 'fix')
const OWNER = answerId('deal', ONE_RECORD, 'owner')

type Write = Awaited<ReturnType<AnswerApi['setField']>>
const taken = {
	blocks_total: 2,
	blocks_filled: 1,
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
}

function editor() {
	return scope.run(() => useAnswerEditor(api as unknown as AnswerApi))!
}

beforeEach(() => {
	scope = effectScope()
	api = {
		document: ref<DocumentData | null>(read()),
		showsOpened: ref(true),
		setField: vi.fn(async () => taken),
		setCell: vi.fn(async () => taken),
		// The read before a write: the document as it is.
		reread: vi.fn(async () => {}),
	}
})

afterEach(() => scope.stop())

// `useDocument` shows a write at once and reads the document back after it:
// on a refusal the read back puts the server's text again, unless that read
// fails too. Here a write of the «one» field does the same by hand.
function optimisticOwner() {
	const answers: ((ok: boolean, readBack?: boolean) => void)[] = []
	api.setField.mockImplementation(
		(_block: string, key: string, value: string) => {
			const doc = api.document.value!
			const before = (doc.blocks[1] as OneBlock).values[key]
			;(doc.blocks[1] as OneBlock).values[key] = value
			return new Promise((resolve) =>
				answers.push((ok, readBack = true) => {
					if (!ok && readBack)
						api.document.value = read(undefined, {
							...(doc.blocks[1] as OneBlock).values,
							[key]: before,
						})
					resolve(ok ? taken : null)
				})
			)
		}
	)
	return answers
}

const STEP_ROWS = [
	{ id: 'A1', step: 'Замер → менеджер', fix: 'Чек-лист' },
	{ id: 'A2', step: 'Менеджер → цех', fix: '' },
]

describe('answer id', () => {
	it('is block|record|column for plain keys', () => {
		expect(STEP).toBe('handoffs|A1|step')
		expect(parseAnswerId(STEP)).toEqual({
			block: 'handoffs',
			record: 'A1',
			column: 'step',
		})
	})

	it('survives a key with a bar or a percent in it', () => {
		const id = answerId('a|b', 'A%1', 'c')
		expect(id.split('|')).toHaveLength(3)
		expect(parseAnswerId(id)).toEqual({
			block: 'a|b',
			record: 'A%1',
			column: 'c',
		})
	})

	it('is null for what is not an answer id', () => {
		expect(parseAnswerId('handoffs|A1')).toBeNull()
	})

	it('names its field by an element id safe in a selector too', () => {
		const field = answerFieldId(answerId('a|b', 'A%1', 'c d'))
		expect(field).toMatch(/^answer-[A-Za-z0-9_-]+$/)
		expect(answerFieldId(STEP)).toBe('answer-handoffs_7c_A1_7c_step')
		// One id per answer: no two answers' fields share it.
		expect(answerFieldId('a_b|c|d')).not.toBe(answerFieldId('a|b|c'))
		expect(answerFieldId('a_7c_|b|c')).not.toBe(answerFieldId('a||b|c'))
	})
})

describe('save', () => {
	it('writes nothing when the text is what the answer was opened on', async () => {
		const e = editor()
		e.open(STEP)
		e.draft.value = '  Замер → менеджер \n'
		expect(await e.save()).toBe(true)
		expect(e.editing.value).toBeNull()
		expect(api.setCell).not.toHaveBeenCalled()
		expect(api.setField).not.toHaveBeenCalled()
	})

	it('writes a cell of a «many», trimmed, and closes at once', async () => {
		const e = editor()
		e.open(STEP)
		e.draft.value = ' Замер → технолог '
		const saved = e.save()
		expect(e.editing.value).toBeNull()
		expect(await saved).toBe(true)
		expect(api.setCell).toHaveBeenCalledWith(
			'handoffs',
			expect.objectContaining({ id: 'A1' }),
			'step',
			'Замер → технолог'
		)
		expect(api.setField).not.toHaveBeenCalled()
	})

	it('writes a field of a «one»', async () => {
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		await e.save()
		expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
		expect(api.setCell).not.toHaveBeenCalled()
	})

	it('clears an answer emptied', async () => {
		const e = editor()
		e.open(OWNER)
		e.draft.value = '   '
		await e.save()
		expect(api.setField).toHaveBeenCalledWith('deal', 'owner', '')
	})
})

describe('one write per answer at a time', () => {
	it('does not open an answer while its write is in flight', async () => {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		const saving = e.save()
		expect(e.isSaving(OWNER)).toBe(true)
		expect(e.open(OWNER)).toBe(false)
		expect(e.editing.value).toBeNull()
		// Another answer opens meanwhile.
		expect(e.open(STEP)).toBe(true)
		await flushPromises()
		answers[0](true)
		await saving
		expect(e.isSaving(OWNER)).toBe(false)
		e.cancel()
		expect(e.open(OWNER)).toBe(true)
	})

	it('opens it again once the write is refused', async () => {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		const saving = e.save()
		await flushPromises()
		answers[0](false)
		await saving
		expect(e.isSaving(OWNER)).toBe(false)
		expect(e.open(OWNER)).toBe(true)
		expect(e.draft.value).toBe('Олег')
	})

	it('does not retry while the retry before is in flight', async () => {
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		await e.save()
		const answers = optimisticOwner()
		const first = e.retry(OWNER)
		expect(await e.retry(OWNER)).toBe(false)
		await flushPromises()
		expect(api.setField).toHaveBeenCalledTimes(2)
		await flushPromises()
		answers[0](true)
		expect(await first).toBe(true)
	})
})

describe('a refused write', () => {
	it('keeps the student’s text in place until a retry is taken', async () => {
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		expect(await e.save()).toBe(false)
		expect(e.failed.value).toEqual({ [OWNER]: 'Олег' })
		expect(e.valueOf(OWNER, 'Марина')).toBe('Олег')
		expect(e.valueOf(STEP, 'Замер → менеджер')).toBe('Замер → менеджер')

		expect(await e.retry(OWNER)).toBe(true)
		expect(api.setField).toHaveBeenLastCalledWith('deal', 'owner', 'Олег')
		expect(e.failed.value).toEqual({})
		expect(e.valueOf(OWNER, 'Олег')).toBe('Олег')
	})

	it('keeps the text when the retry is refused too', async () => {
		api.setField.mockResolvedValue(null)
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		await e.save()
		expect(await e.retry(OWNER)).toBe(false)
		expect(e.failed.value).toEqual({ [OWNER]: 'Олег' })
	})

	it('counts a write that throws as refused', async () => {
		api.setField.mockRejectedValueOnce(new Error('offline'))
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		expect(await e.save()).toBe(false)
		expect(e.failed.value[OWNER]).toBe('Олег')
	})

	it('moves the kept text into the draft when the answer is opened again', async () => {
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		await e.save()
		e.open(OWNER)
		expect(e.failed.value).toEqual({})
		expect(e.draft.value).toBe('Олег')
		// Left as reopened, the kept text still differs from the server's: it
		// is written, not lost.
		await e.save()
		expect(api.setField).toHaveBeenLastCalledWith('deal', 'owner', 'Олег')
	})

	it('opens on the kept text, not the server’s', async () => {
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		await e.save()
		e.open(OWNER)
		expect(e.draft.value).toBe('Олег')
		await e.save()
		expect(api.setField).toHaveBeenLastCalledWith('deal', 'owner', 'Олег')
	})

	it('does not retry over the agent’s text written since: the student chooses', async () => {
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		await e.save()
		api.document.value = read(undefined, { owner: 'Агент', with: '' })
		expect(await e.retry(OWNER)).toBe(false)
		expect(api.setField).toHaveBeenCalledTimes(1)
		expect(e.editing.value).toBe(OWNER)
		expect(e.draft.value).toBe('Олег')
		expect(e.conflict.value).toBe('Агент')
	})

	it('retries over a server text with spaces around it', async () => {
		api.document.value = read(undefined, { owner: ' Марина ', with: '' })
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		await e.save()
		expect(await e.retry(OWNER)).toBe(true)
		expect(api.setField).toHaveBeenCalledTimes(2)
	})

	it('takes a refusal read back as no agent’s change', async () => {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		const first = e.save()
		await flushPromises()
		answers[0](false)
		await first
		e.open(OWNER)
		expect(e.conflict.value).toBeNull()
	})
})

describe('a refused write whose read back failed too', () => {
	// The page still shows the refused «Олег» as the answer; the server
	// holds «Марина». The connection is down: the reads before the next
	// writes fail as well.
	async function refusedShown() {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		const first = e.save()
		await flushPromises()
		answers[0](false, false)
		expect(await first).toBe(false)
		api.reread.mockRejectedValue(new Error('offline'))
		return { answers, e }
	}

	it('is written again when the answer is reopened and left as is', async () => {
		const { answers, e } = await refusedShown()
		e.open(OWNER)
		expect(e.conflict.value).toBeNull()
		const second = e.save()
		await flushPromises()
		expect(api.setField).toHaveBeenCalledTimes(2)
		await flushPromises()
		answers[1](true)
		expect(await second).toBe(true)
	})

	it('writes the text it replaced when the student puts that back', async () => {
		const { e } = await refusedShown()
		e.open(OWNER)
		e.draft.value = 'Марина'
		e.save()
		await flushPromises()
		expect(api.setField).toHaveBeenLastCalledWith('deal', 'owner', 'Марина')
	})

	it('is written even after a cancel, while the page still shows it', async () => {
		const { e } = await refusedShown()
		e.open(OWNER)
		e.cancel()
		e.open(OWNER)
		e.save()
		await flushPromises()
		expect(api.setField).toHaveBeenCalledTimes(2)
	})

	it('shows the agent’s later text as a conflict, until taken', async () => {
		const { e } = await refusedShown()
		api.document.value = read(undefined, { owner: 'Агент', with: '' })
		e.open(OWNER)
		expect(e.conflict.value).toBe('Агент')
		e.takeAgent()
		e.open(OWNER)
		expect(e.conflict.value).toBeNull()
	})
})

describe('a refused text given up', () => {
	it('by cancel, does not set the next open against the agent', async () => {
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		await e.save()
		e.open(OWNER)
		const undo = e.cancel()!
		expect(undo).not.toBeNull()
		api.document.value = read(undefined, { owner: 'Агент', with: '' })
		e.open(OWNER)
		expect(e.conflict.value).toBeNull()
		expect(await e.save()).toBe(true)
		expect(api.setField).toHaveBeenCalledTimes(1)
		// Undone, the given-up text comes back measured as before.
		undo.undo()
		expect(e.draft.value).toBe('Олег')
		expect(e.conflict.value).toBe('Агент')
	})

	it('by keeping a text that is the agent’s, settles', async () => {
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		await e.save()
		api.document.value = read(undefined, { owner: 'Агент', with: '' })
		e.open(OWNER)
		e.draft.value = 'Агент'
		expect(await e.keepMine()).toBe(true)
		e.open(OWNER)
		expect(e.conflict.value).toBeNull()
	})
})

describe('the agent writes while the answer is open', () => {
	it('flags the agent’s text; leaving writes nothing', async () => {
		const e = editor()
		e.open(STEP)
		e.draft.value = 'Замер → технолог'
		api.document.value = read([
			{ id: 'A1', step: 'Замер → менеджер и цех', fix: 'Чек-лист' },
			{ id: 'A2', step: 'Менеджер → цех', fix: '' },
		])
		await nextTick()
		expect(e.conflict.value).toBe('Замер → менеджер и цех')
		expect(await e.save()).toBe(false)
		expect(api.setCell).not.toHaveBeenCalled()
		expect(e.editing.value).toBe(STEP)
		expect(e.draft.value).toBe('Замер → технолог')
		// A conflict is not a refused write.
		expect(e.failed.value).toEqual({})
	})

	it('sees the agent’s text even before a watcher has run', async () => {
		const e = editor()
		e.open(STEP)
		e.draft.value = 'Замер → технолог'
		api.document.value = read([{ id: 'A1', step: 'Агент', fix: '' }])
		expect(await e.save()).toBe(false)
		expect(api.setCell).not.toHaveBeenCalled()
	})

	it('takes the agent’s version without writing', async () => {
		const e = editor()
		e.open(STEP)
		e.draft.value = 'Замер → технолог'
		api.document.value = read([{ id: 'A1', step: 'Агент', fix: '' }])
		await nextTick()
		e.takeAgent()
		expect(e.editing.value).toBeNull()
		expect(e.conflict.value).toBeNull()
		await flushPromises()
		expect(api.setCell).not.toHaveBeenCalled()
	})

	it('keeps the student’s version by writing the draft', async () => {
		const e = editor()
		e.open(STEP)
		e.draft.value = 'Замер → технолог'
		api.document.value = read([{ id: 'A1', step: 'Агент', fix: '' }])
		await nextTick()
		expect(await e.keepMine()).toBe(true)
		expect(e.editing.value).toBeNull()
		expect(api.setCell).toHaveBeenCalledWith(
			'handoffs',
			expect.objectContaining({ id: 'A1' }),
			'step',
			'Замер → технолог'
		)
	})

	it('merges another answer’s change silently', async () => {
		const e = editor()
		e.open(STEP)
		e.draft.value = 'Замер → технолог'
		api.document.value = read(
			[
				{ id: 'A1', step: 'Замер → менеджер', fix: 'Другая мера' },
				{ id: 'A2', step: 'Менеджер → цех', fix: 'Звонок' },
			],
			{ owner: 'Олег', with: 'Цех' }
		)
		await nextTick()
		expect(e.conflict.value).toBeNull()
		await e.save()
		expect(api.setCell).toHaveBeenCalledTimes(1)
	})

	it('is no conflict when only spaces around the text changed', async () => {
		const e = editor()
		e.open(OWNER)
		api.document.value = read(undefined, { owner: ' Марина ', with: '' })
		await nextTick()
		expect(e.conflict.value).toBeNull()
	})
})

describe('the read before a write', () => {
	it('fails, but a read before it brought the agent’s text: no write, the conflict', async () => {
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		// A read the socket started lands; the save's own read fails.
		api.reread.mockImplementationOnce(async () => {
			api.document.value = read(undefined, { owner: 'Агент', with: '' })
			throw new Error('offline')
		})
		expect(await e.save()).toBe(false)
		expect(api.setField).not.toHaveBeenCalled()
		expect(e.editing.value).toBe(OWNER)
		expect(e.draft.value).toBe('Олег')
		expect(e.conflict.value).toBe('Агент')
	})

	it('refused by the server: nothing is written, the draft is open again', async () => {
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		api.reread.mockImplementationOnce(async () => {
			api.document.value = null
		})
		expect(await e.save()).toBe(false)
		expect(api.setField).not.toHaveBeenCalled()
		expect(e.isSaving(OWNER)).toBe(false)
		expect(e.editing.value).toBe(OWNER)
		expect(e.draft.value).toBe('Олег')
	})

	it('finds the server holding a refused text already: no second write', async () => {
		// Taken by the server, but the answer never came and the read back
		// failed: the page holds the text as refused, shown as the server's.
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		const first = e.save()
		await flushPromises()
		answers[0](false, false)
		await first
		expect(e.failed.value).toEqual({ [OWNER]: 'Олег' })
		api.reread.mockImplementationOnce(async () => {
			api.document.value = read(undefined, { owner: 'Олег', with: '' })
		})
		expect(await e.retry(OWNER)).toBe(true)
		expect(api.setField).toHaveBeenCalledTimes(1)
		expect(e.failed.value).toEqual({})
	})
})

describe('a save that cannot wait', () => {
	it('writes at once, without the read before the write', () => {
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		void e.save({ now: true })
		expect(api.reread).not.toHaveBeenCalled()
		expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
	})

	it('a save waiting for its read writes once hurried', async () => {
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		api.reread.mockReturnValueOnce(new Promise(() => {}))
		const saved = e.save()
		await flushPromises()
		expect(api.setField).not.toHaveBeenCalled()
		e.hurry()
		expect(await saved).toBe(true)
		expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
	})

	it('still writes nothing over a conflict on the page', async () => {
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		api.document.value = read(undefined, { owner: 'Агент', with: '' })
		expect(await e.save({ now: true })).toBe(false)
		expect(api.setField).not.toHaveBeenCalled()
	})
})

describe('opening another answer', () => {
	it('saves the open one first', async () => {
		const e = editor()
		e.open(STEP)
		e.draft.value = 'Замер → технолог'
		expect(e.open(OWNER)).toBe(true)
		// Written once the read before the write is in.
		await flushPromises()
		expect(api.setCell).toHaveBeenCalledWith(
			'handoffs',
			expect.objectContaining({ id: 'A1' }),
			'step',
			'Замер → технолог'
		)
		expect(e.editing.value).toBe(OWNER)
		expect(e.draft.value).toBe('Марина')
	})

	it('leaves a conflicted answer open rather than write over the agent', async () => {
		const e = editor()
		e.open(STEP)
		e.draft.value = 'Замер → технолог'
		api.document.value = read([{ id: 'A1', step: 'Агент', fix: '' }])
		await nextTick()
		expect(e.open(OWNER)).toBe(false)
		expect(e.editing.value).toBe(STEP)
		expect(e.draft.value).toBe('Замер → технолог')
		expect(e.conflict.value).toBe('Агент')
		expect(e.failed.value).toEqual({})
		expect(api.setCell).not.toHaveBeenCalled()
	})

	it('opening the open one again keeps its draft', () => {
		const e = editor()
		e.open(STEP)
		e.draft.value = 'Замер → технолог'
		expect(e.open(STEP)).toBe(true)
		expect(e.draft.value).toBe('Замер → технолог')
	})

	it('refuses an answer the document does not have', () => {
		const e = editor()
		expect(e.open(answerId('handoffs', 'Z9', 'step'))).toBe(false)
		expect(e.open(answerId('nope', ONE_RECORD, 'x'))).toBe(false)
		expect(e.open(answerId('deal', ONE_RECORD, 'nope'))).toBe(false)
		expect(e.open(answerId('handoffs', 'A1', 'nope'))).toBe(false)
		expect(e.open('garbage')).toBe(false)
		expect(e.editing.value).toBeNull()
	})
})

describe('cancel', () => {
	it('is null when the text was not changed', () => {
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Марина '
		expect(e.cancel()).toBeNull()
		expect(e.editing.value).toBeNull()
		expect(e.cancel()).toBeNull()
	})

	it('offers an undo that reopens the answer with the same draft', async () => {
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		const undo = e.cancel()
		expect(e.editing.value).toBeNull()
		expect(undo).not.toBeNull()
		await flushPromises()
		expect(api.setField).not.toHaveBeenCalled()
		expect(undo!.undo()).toBe(true)
		expect(e.editing.value).toBe(OWNER)
		expect(e.draft.value).toBe('Олег')
	})

	it('undone after the agent wrote, still shows the conflict', async () => {
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		const undo = e.cancel()!
		api.document.value = read(undefined, { owner: 'Агент', with: '' })
		undo.undo()
		await nextTick()
		expect(e.conflict.value).toBe('Агент')
		expect(await e.save()).toBe(false)
		expect(api.setField).not.toHaveBeenCalled()
	})

	it('undone while the answer’s write is in flight, does nothing', () => {
		optimisticOwner()
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		const undo = e.cancel()!
		e.open(OWNER)
		e.draft.value = 'Цех'
		e.save()
		expect(undo.undo()).toBe(false)
		expect(e.editing.value).toBeNull()
	})

	it('undone while another answer stays open in conflict, says so', async () => {
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		const undo = e.cancel()!
		e.open(STEP)
		e.draft.value = 'Моё'
		api.document.value = read([{ id: 'A1', step: 'Агент', fix: '' }])
		await nextTick()
		// The page keeps offering the undo.
		expect(undo.undo()).toBe(false)
		expect(e.editing.value).toBe(STEP)
	})
})

it('an undo does not replace a newer refused text of the answer', async () => {
	const e = editor()
	e.open(OWNER)
	e.draft.value = 'Олег'
	const undo = e.cancel()!
	api.setField.mockResolvedValueOnce(null)
	e.open(OWNER)
	e.draft.value = 'Цех'
	await e.save()
	undo.undo()
	expect(e.editing.value).toBeNull()
	expect(e.failed.value).toEqual({ [OWNER]: 'Цех' })
})

describe('the agent deletes the row', () => {
	it('closes the open answer without writing and hands its draft over', async () => {
		const e = editor()
		e.open(FIX2)
		e.draft.value = 'Звонок'
		api.document.value = read([STEP_ROWS[0]])
		await nextTick()
		expect(e.editing.value).toBeNull()
		expect(e.conflict.value).toBeNull()
		expect(e.dropped.value).toEqual([{ id: FIX2, text: 'Звонок' }])
		await e.save()
		expect(api.setCell).not.toHaveBeenCalled()
	})

	it('drops nothing to tell when the draft was not changed', async () => {
		const e = editor()
		e.open(FIX2)
		api.document.value = read([{ id: 'A1', step: '', fix: '' }])
		await nextTick()
		expect(e.editing.value).toBeNull()
		expect(e.dropped.value).toEqual([])
	})

	it('saving before the watcher ran writes nothing to the gone row', async () => {
		const e = editor()
		e.open(FIX2)
		e.draft.value = 'Звонок'
		api.document.value = read([{ id: 'A1', step: '', fix: '' }])
		expect(await e.save()).toBe(false)
		expect(api.setCell).not.toHaveBeenCalled()
		expect(e.editing.value).toBeNull()
		expect(e.dropped.value).toEqual([{ id: FIX2, text: 'Звонок' }])
	})

	it('«keep mine» on a row just deleted hands the draft over', async () => {
		const e = editor()
		e.open(FIX2)
		e.draft.value = 'Звонок'
		api.document.value = read([{ id: 'A1', step: '', fix: '' }])
		expect(await e.keepMine()).toBe(false)
		expect(e.dropped.value).toEqual([{ id: FIX2, text: 'Звонок' }])
	})

	it('found by the read before the write: nothing is written, the text is handed over', async () => {
		const e = editor()
		e.open(FIX2)
		e.draft.value = 'Звонок'
		api.reread.mockImplementationOnce(async () => {
			api.document.value = read([STEP_ROWS[0]])
		})
		expect(await e.save()).toBe(false)
		expect(api.setCell).not.toHaveBeenCalled()
		expect(e.isSaving(FIX2)).toBe(false)
		expect(e.dropped.value).toEqual([{ id: FIX2, text: 'Звонок' }])
	})

	it('during a write refused, hands its text over', async () => {
		let refuse!: (v: null) => void
		api.setCell.mockImplementationOnce(
			() => new Promise((resolve) => (refuse = resolve))
		)
		const e = editor()
		e.open(FIX2)
		e.draft.value = 'Звонок'
		const first = e.save()
		await flushPromises()
		api.document.value = read([{ id: 'A1', step: '', fix: '' }])
		refuse(null)
		await first
		expect(e.failed.value).toEqual({})
		expect(e.dropped.value).toEqual([{ id: FIX2, text: 'Звонок' }])
	})

	it('after a write was refused, hands the kept text over', async () => {
		api.setCell.mockResolvedValueOnce(null)
		const e = editor()
		e.open(FIX2)
		e.draft.value = 'Звонок'
		await e.save()
		expect(e.failed.value[FIX2]).toBe('Звонок')
		api.document.value = read([{ id: 'A1', step: '', fix: '' }])
		await nextTick()
		expect(e.failed.value).toEqual({})
		expect(e.dropped.value).toEqual([{ id: FIX2, text: 'Звонок' }])
	})

	it('reports every row with a kept text, until the page clears them', async () => {
		api.setCell.mockResolvedValue(null)
		const FIX1 = answerId('handoffs', 'A1', 'fix')
		const e = editor()
		e.open(FIX1)
		e.draft.value = 'Чек-лист и звонок'
		await e.save()
		e.open(FIX2)
		e.draft.value = 'Звонок'
		await e.save()
		api.document.value = read([])
		await nextTick()
		expect(e.dropped.value).toEqual([
			{ id: FIX1, text: 'Чек-лист и звонок' },
			{ id: FIX2, text: 'Звонок' },
		])
		e.clearDropped()
		expect(e.dropped.value).toEqual([])
	})
})

describe('a read that brings no document', () => {
	// A refused read (`ok: false`) of the document still opened.
	it('keeps the open answer and its draft until the document is back', async () => {
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		api.document.value = null
		await nextTick()
		expect(e.editing.value).toBe(OWNER)
		expect(e.draft.value).toBe('Олег')
		expect(e.dropped.value).toEqual([])
		expect(await e.save()).toBe(false)
		expect(await e.keepMine()).toBe(false)
		expect(e.editing.value).toBe(OWNER)
		expect(api.setField).not.toHaveBeenCalled()
		api.document.value = read()
		await nextTick()
		expect(await e.save()).toBe(true)
		expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
	})

	it('does not retry until the document is back', async () => {
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		await e.save()
		api.document.value = null
		expect(await e.retry(OWNER)).toBe(false)
		expect(api.setField).toHaveBeenCalledTimes(1)
		expect(e.failed.value).toEqual({ [OWNER]: 'Олег' })
	})

	it('keeps a refused text too', async () => {
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		await e.save()
		api.document.value = null
		await nextTick()
		expect(e.failed.value).toEqual({ [OWNER]: 'Олег' })
		expect(e.dropped.value).toEqual([])
	})
})

describe('another document opened', () => {
	it('closes the answer and forgets what was kept for the last one', async () => {
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		await e.save()
		e.open(STEP)
		e.draft.value = 'Замер → технолог'
		api.showsOpened.value = false
		api.document.value = null
		await nextTick()
		expect(e.editing.value).toBeNull()
		expect(e.failed.value).toEqual({})
		expect(e.dropped.value).toEqual([])
		expect(api.setCell).not.toHaveBeenCalled()
	})

	it('ignores the answer to a write made for the last document', async () => {
		let refuse!: (v: null) => void
		api.setField.mockImplementationOnce(
			() => new Promise((resolve) => (refuse = resolve))
		)
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		const first = e.save()
		await flushPromises()
		api.showsOpened.value = false
		api.document.value = null
		expect(e.isSaving(OWNER)).toBe(false)
		await nextTick()
		api.showsOpened.value = true
		api.document.value = read()
		refuse(null)
		expect(await first).toBe(false)
		expect(e.failed.value).toEqual({})
		expect(e.isSaving(OWNER)).toBe(false)
		expect(e.open(OWNER)).toBe(true)
	})

	it('an undo from the last one does nothing', async () => {
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		const undo = e.cancel()!
		api.showsOpened.value = false
		api.document.value = null
		await nextTick()
		api.showsOpened.value = true
		api.document.value = read()
		expect(undo.undo()).toBe(false)
		expect(e.editing.value).toBeNull()
	})

	it('the texts dropped with deleted rows are not the new one’s news', async () => {
		const e = editor()
		e.open(FIX2)
		e.draft.value = 'Звонок'
		api.document.value = read([{ id: 'A1', step: '', fix: '' }])
		await nextTick()
		expect(e.dropped.value).not.toEqual([])
		api.showsOpened.value = false
		expect(e.dropped.value).toEqual([])
	})
})

describe('the API', () => {
	it('opens an answer on what the server holds', () => {
		const e = editor()
		expect(e.open(OWNER)).toBe(true)
		expect(e.draft.value).toBe('Марина')
		e.cancel()
		e.open(FIX2)
		expect(e.draft.value).toBe('')
	})

	it('tells an answer saving only by isSaving', () => {
		const e = editor()
		expect(e).not.toHaveProperty('savingIds')
		expect(e.isSaving(OWNER)).toBe(false)
	})

	it('does not let the page set the state it only reads', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		const e = editor()
		;(e.editing as unknown as { value: string }).value = OWNER
		;(e.dropped as unknown as { value: unknown[] }).value = [1]
		expect(e.editing.value).toBeNull()
		expect(e.dropped.value).toEqual([])
		warn.mockRestore()
	})
})

it('a draft the agent wrote too is no conflict: it closes without a write', async () => {
	const e = editor()
	e.open(OWNER)
	e.draft.value = 'Олег'
	api.document.value = read(undefined, { owner: ' Олег ', with: '' })
	await nextTick()
	expect(e.conflict.value).toBeNull()
	expect(await e.save()).toBe(true)
	expect(e.editing.value).toBeNull()
	expect(api.setField).not.toHaveBeenCalled()
})

describe('a retry and the row deleted at once', () => {
	async function refusedRow() {
		api.setCell.mockResolvedValueOnce(null)
		const e = editor()
		e.open(FIX2)
		e.draft.value = 'Звонок'
		await e.save()
		expect(e.failed.value[FIX2]).toBe('Звонок')
		return e
	}

	it('hands the text over once when the retry in flight is refused', async () => {
		const e = await refusedRow()
		let refuse!: (v: null) => void
		api.setCell.mockImplementationOnce(
			() => new Promise((resolve) => (refuse = resolve))
		)
		const retried = e.retry(FIX2)
		await flushPromises()
		api.document.value = read([STEP_ROWS[0]])
		await nextTick()
		refuse(null)
		expect(await retried).toBe(false)
		await nextTick()
		expect(e.dropped.value).toEqual([{ id: FIX2, text: 'Звонок' }])
		expect(e.failed.value).toEqual({})
	})

	it('hands the text over once when the retry follows the read in the same tick', async () => {
		const e = await refusedRow()
		api.document.value = read([STEP_ROWS[0]])
		expect(await e.retry(FIX2)).toBe(false)
		await nextTick()
		expect(e.dropped.value).toEqual([{ id: FIX2, text: 'Звонок' }])
		expect(e.failed.value).toEqual({})
	})

	it('does not call a retry taken lost', async () => {
		const e = await refusedRow()
		let take!: (v: typeof taken) => void
		api.setCell.mockImplementationOnce(
			() => new Promise((resolve) => (take = resolve))
		)
		const retried = e.retry(FIX2)
		await flushPromises()
		api.document.value = read([STEP_ROWS[0]])
		await nextTick()
		take(taken)
		expect(await retried).toBe(true)
		await nextTick()
		expect(e.dropped.value).toEqual([])
		expect(e.failed.value).toEqual({})
	})
})

describe('a refused text given up by cancel, its read back taken', () => {
	async function givenUp() {
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		await e.save()
		e.open(OWNER)
		expect(e.cancel()).not.toBeNull()
		api.setField.mockClear()
		return e
	}

	it('leaves nothing to write or undo on an untouched open', async () => {
		const e = await givenUp()
		e.open(OWNER)
		expect(e.cancel()).toBeNull()
		e.open(OWNER)
		expect(await e.save()).toBe(true)
		expect(api.setField).not.toHaveBeenCalled()
	})

	it('sees the agent writing that very text as the agent’s', async () => {
		const e = await givenUp()
		e.open(OWNER)
		api.document.value = read(undefined, { owner: 'Олег', with: '' })
		await nextTick()
		expect(e.conflict.value).toBe('Олег')
		expect(await e.save()).toBe(false)
		expect(api.setField).not.toHaveBeenCalled()
	})
})

describe('a refused text shown as the server’s, then cancelled', () => {
	async function cancelled() {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		const first = e.save()
		await flushPromises()
		answers[0](false, false)
		await first
		// The connection is down: the reads before the next writes fail too.
		api.reread.mockRejectedValue(new Error('offline'))
		e.open(OWNER)
		expect(e.cancel()).not.toBeNull()
		return { answers, e }
	}

	it('stays marked as not saved, with its retry', async () => {
		const { answers, e } = await cancelled()
		expect(e.failed.value).toEqual({ [OWNER]: 'Олег' })
		const retried = e.retry(OWNER)
		await flushPromises()
		expect(api.setField).toHaveBeenLastCalledWith('deal', 'owner', 'Олег')
		await flushPromises()
		answers[1](true)
		expect(await retried).toBe(true)
		expect(e.failed.value).toEqual({})
	})

	it('stays marked when a read shows the server’s text again', async () => {
		const { e } = await cancelled()
		api.document.value = read()
		await nextTick()
		expect(e.failed.value).toEqual({ [OWNER]: 'Олег' })
		e.open(OWNER)
		expect(e.draft.value).toBe('Олег')
	})
})

describe('an undo older than the answer’s state', () => {
	it('is blocked once the answer was written since', async () => {
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'A'
		const undo = e.cancel()!
		e.open(OWNER)
		e.draft.value = 'B'
		await e.save()
		// As `useDocument` shows the taken write.
		api.document.value = read(undefined, { owner: 'B', with: '' })
		expect(undo.undo()).toBe(false)
		expect(e.editing.value).toBeNull()
	})

	it('does not bring back a refusal the screen no longer shows', async () => {
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		await e.save()
		e.open(OWNER)
		e.draft.value = 'Цех'
		const undo = e.cancel()!
		// The agent writes the refused text itself.
		api.document.value = read(undefined, { owner: 'Олег', with: '' })
		expect(undo.undo()).toBe(true)
		expect(e.draft.value).toBe('Цех')
		expect(e.conflict.value).toBe('Олег')
		expect(await e.save()).toBe(false)
		expect(api.setField).toHaveBeenCalledTimes(1)
	})

	it('is blocked when the answer is open with another draft', () => {
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		const undo = e.cancel()!
		e.open(OWNER)
		e.draft.value = 'Цех'
		expect(undo.undo()).toBe(false)
		expect(e.draft.value).toBe('Цех')
		e.draft.value = 'Олег'
		expect(undo.undo()).toBe(true)
	})

	it('does not replace a newer refused text the screen shows as the server’s', async () => {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		const first = e.save()
		await flushPromises()
		answers[0](false)
		await first
		e.open(OWNER)
		const undo = e.cancel()!
		e.open(OWNER)
		e.draft.value = 'Цех'
		const second = e.save()
		await flushPromises()
		answers[1](false, false)
		await second
		// The connection is down: the read before the next write fails too.
		api.reread.mockRejectedValue(new Error('offline'))
		e.open(OWNER)
		e.cancel()
		// «Цех» is still on screen, unconfirmed: the older undo must not
		// bring back «Олег» measured as if «Цех» were the agent's.
		expect(undo.undo()).toBe(false)
		expect(e.editing.value).toBeNull()
		e.open(OWNER)
		expect(e.conflict.value).toBeNull()
		const third = e.save()
		expect(api.setField).toHaveBeenLastCalledWith('deal', 'owner', 'Цех')
		await flushPromises()
		answers[2](true)
		expect(await third).toBe(true)
	})
})

describe('a record the student deletes', () => {
	it('forgets its refused texts, so the deletion is not the agent’s', async () => {
		api.setCell.mockResolvedValue(null)
		const e = editor()
		e.open(STEP)
		e.draft.value = 'Мой текст'
		await e.save()
		expect(e.failed.value[STEP]).toBe('Мой текст')
		e.forget([STEP, answerId('handoffs', 'A1', 'fix')])
		expect(e.failed.value).toEqual({})
		api.document.value = read([STEP_ROWS[1]])
		await nextTick()
		expect(e.dropped.value).toEqual([])
	})

	it('puts them back when the deletion was refused', async () => {
		api.setCell.mockResolvedValue(null)
		const e = editor()
		e.open(STEP)
		e.draft.value = 'Мой текст'
		await e.save()
		const end = e.forget([STEP])
		expect(e.failed.value).toEqual({})
		end(false)
		expect(e.failed.value[STEP]).toBe('Мой текст')
	})

	it('hands them over as lost when the agent deleted the record meanwhile', async () => {
		api.setCell.mockResolvedValue(null)
		const e = editor()
		e.open(STEP)
		e.draft.value = 'Мой текст'
		await e.save()
		const end = e.forget([STEP])
		api.document.value = read([STEP_ROWS[1]])
		await nextTick()
		end(false)
		expect(e.dropped.value).toEqual([{ id: STEP, text: 'Мой текст' }])
	})

	it('keeps them while the document is not read, for the next read to judge', async () => {
		api.setCell.mockResolvedValue(null)
		const e = editor()
		e.open(STEP)
		e.draft.value = 'Мой текст'
		await e.save()
		const end = e.forget([STEP])
		api.document.value = null
		await nextTick()
		end(false)
		expect(e.failed.value[STEP]).toBe('Мой текст')
		api.document.value = read()
		await nextTick()
		expect(e.failed.value[STEP]).toBe('Мой текст')
		expect(e.dropped.value).toEqual([])
	})

	it('does not open its answers until the deletion has ended', async () => {
		api.setCell.mockResolvedValue(null)
		const e = editor()
		e.open(STEP)
		e.draft.value = 'Мой текст'
		const undo = e.cancel()!
		const end = e.forget([STEP])
		// Opened meanwhile (the gaps panel, an undo), the field would hold
		// the server's text while the refused one waits to come back.
		expect(e.open(STEP)).toBe(false)
		expect(undo.undo()).toBe(false)
		end(false)
		expect(e.open(STEP)).toBe(true)
	})

	it('keeps them closed once the deletion is taken', () => {
		const e = editor()
		const end = e.forget([STEP])
		end(true)
		// The read back may have failed and left the row on the page; the
		// server has none to write to.
		expect(e.open(STEP)).toBe(false)
	})

	it('settles once the writes of its answers have landed', async () => {
		let land = (_answer: Write) => {}
		api.setCell.mockImplementation(
			() => new Promise<Write>((resolve) => (land = resolve))
		)
		const e = editor()
		const done = vi.fn()
		await e.settle([STEP]).then(done)
		expect(done).toHaveBeenCalledTimes(1)
		e.open(STEP)
		e.draft.value = 'Мой текст'
		void e.save()
		const settled = vi.fn()
		void e.settle([STEP, FIX2]).then(settled)
		await flushPromises()
		expect(settled).not.toHaveBeenCalled()
		land(taken)
		await flushPromises()
		expect(settled).toHaveBeenCalledTimes(1)
	})
})

describe('whether an answer shows', () => {
	it('shows a filled, open, saving or refused answer; an empty one on demand', async () => {
		let land = (_answer: Write) => {}
		api.setCell.mockImplementation(
			() => new Promise<Write>((resolve) => (land = resolve))
		)
		const e = editor()
		expect(e.shows(STEP, 'Замер', false)).toBe(true)
		expect(e.shows(FIX2, '', false)).toBe(false)
		expect(e.shows(FIX2, '', true)).toBe(true)
		e.open(FIX2)
		expect(e.shows(FIX2, '', false)).toBe(true)
		e.draft.value = 'Мера'
		void e.save()
		expect(e.shows(FIX2, '', false)).toBe(true)
		land(null)
		await flushPromises()
		expect(e.shows(FIX2, '', false)).toBe(true)
	})

	it('shows a refused clearing, empty as it is: it holds «Try again»', async () => {
		api.setCell.mockResolvedValue(null)
		const e = editor()
		e.open(STEP)
		e.draft.value = ''
		await e.save()
		expect(e.failed.value[STEP]).toBe('')
		expect(e.shows(STEP, '', false)).toBe(true)
	})
})

// What the page asks before it lets the student leave (a link, «Back», the
// tab closing): a text of theirs the server does not hold yet.
describe('unsaved', () => {
	it('is nothing with no answer open, or one open and untouched', () => {
		const e = editor()
		expect(e.unsaved.value).toBe(false)
		e.open(OWNER)
		expect(e.unsaved.value).toBe(false)
	})

	it('is an open answer whose draft changed', () => {
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		expect(e.unsaved.value).toBe(true)
		e.draft.value = 'Марина '
		expect(e.unsaved.value).toBe(false)
	})

	it('is a write in flight until it lands', async () => {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		const saved = e.save()
		expect(e.unsaved.value).toBe(true)
		await flushPromises()
		answers[0](true)
		await saved
		expect(e.unsaved.value).toBe(false)
	})

	it('is a refused text kept on the page', async () => {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		const saved = e.save()
		await flushPromises()
		answers[0](false)
		await saved
		expect(e.editing.value).toBeNull()
		expect(e.unsaved.value).toBe(true)
	})
})

// What the page waits for before it decides whether leaving loses anything:
// a deletion whose outcome has yet to bring the refused texts back.
describe('settling', () => {
	it('lasts while a write is in flight', async () => {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER)
		e.draft.value = 'Олег'
		const saved = e.save()
		expect(e.settling.value).toBe(true)
		await flushPromises()
		answers[0](true)
		await saved
		expect(e.settling.value).toBe(false)
	})

	it('lasts until a deletion’s outcome is in, once only', () => {
		const e = editor()
		const end = e.forget([STEP])
		expect(e.settling.value).toBe(true)
		end(false)
		expect(e.settling.value).toBe(false)
		end(false)
		expect(e.settling.value).toBe(false)
	})
})

// One place for the page's controls to send the student when the answer in
// conflict keeps another from opening.
describe('to the conflict', () => {
	it('focuses the open answer’s field only while it is in conflict', () => {
		const e = editor()
		const textarea = document.createElement('textarea')
		textarea.id = answerFieldId(OWNER)
		document.body.append(textarea)
		try {
			e.open(OWNER)
			e.draft.value = 'Олег'
			expect(e.toConflict()).toBe(false)
			expect(document.activeElement).not.toBe(textarea)
			api.document.value = read(undefined, { owner: 'Агент', with: '' })
			expect(e.toConflict()).toBe(true)
			expect(document.activeElement).toBe(textarea)
		} finally {
			textarea.remove()
		}
	})
})
