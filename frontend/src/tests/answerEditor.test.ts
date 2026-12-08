import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, type EffectScope } from 'vue'
import { flushPromises } from '@vue/test-utils'
import type { DocumentData, ManyBlock, OneBlock } from '@/utils/documentTable'
import { ONE_RECORD } from '@/utils/documentView'
import {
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
	}
})

afterEach(() => scope.stop())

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
})

describe('save', () => {
	it('writes nothing when the text is what the answer was opened on', async () => {
		const e = editor()
		e.open(STEP, 'Замер → менеджер')
		e.draft.value = '  Замер → менеджер \n'
		expect(await e.save()).toBe(true)
		expect(e.editing.value).toBeNull()
		expect(api.setCell).not.toHaveBeenCalled()
		expect(api.setField).not.toHaveBeenCalled()
	})

	it('writes a cell of a «many», trimmed, and closes at once', async () => {
		const e = editor()
		e.open(STEP, 'Замер → менеджер')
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
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		await e.save()
		expect(api.setField).toHaveBeenCalledWith('deal', 'owner', 'Олег')
		expect(api.setCell).not.toHaveBeenCalled()
	})

	it('clears an answer emptied', async () => {
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = '   '
		await e.save()
		expect(api.setField).toHaveBeenCalledWith('deal', 'owner', '')
	})
})

describe('a refused write', () => {
	it('keeps the student’s text in place until a retry is taken', async () => {
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER, 'Марина')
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
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		await e.save()
		expect(await e.retry(OWNER)).toBe(false)
		expect(e.failed.value).toEqual({ [OWNER]: 'Олег' })
	})

	it('counts a write that throws as refused', async () => {
		api.setField.mockRejectedValueOnce(new Error('offline'))
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		expect(await e.save()).toBe(false)
		expect(e.failed.value[OWNER]).toBe('Олег')
	})

	it('moves the kept text into the draft when the answer is opened again', async () => {
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		await e.save()
		e.open(OWNER, e.valueOf(OWNER, 'Марина'))
		expect(e.failed.value).toEqual({})
		expect(e.draft.value).toBe('Олег')
		// Left as reopened, the kept text still differs from the server's: it
		// is written, not lost.
		await e.save()
		expect(api.setField).toHaveBeenLastCalledWith('deal', 'owner', 'Олег')
	})

	it('sends a second write of an answer only once the first is answered', async () => {
		let refuse!: (v: null) => void
		api.setField.mockImplementationOnce(
			() => new Promise((resolve) => (refuse = resolve))
		)
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const first = e.save()
		e.open(OWNER, 'Олег')
		e.draft.value = 'Олег Петрович'
		const second = e.save()
		await flushPromises()
		// One at a time: the older one landing last would undo the newer.
		expect(api.setField).toHaveBeenCalledTimes(1)
		refuse(null)
		await first
		expect(await second).toBe(true)
		expect(api.setField).toHaveBeenCalledTimes(2)
		expect(api.setField).toHaveBeenLastCalledWith(
			'deal',
			'owner',
			'Олег Петрович'
		)
		// Only the last write of an answer decides what is kept.
		expect(e.failed.value).toEqual({})
	})

	it('does not send a write a later one replaced while it waited', async () => {
		let answer!: (v: typeof taken) => void
		api.setField.mockImplementationOnce(
			() => new Promise((resolve) => (answer = resolve))
		)
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const first = e.save()
		e.open(OWNER, 'Олег')
		e.draft.value = 'Олег П.'
		const second = e.save()
		e.open(OWNER, 'Олег П.')
		e.draft.value = 'Олег Петрович'
		const third = e.save()
		// Taken, and read back.
		api.document.value = read(undefined, { owner: 'Олег', with: '' })
		answer(taken)
		await Promise.all([first, second, third])
		expect(api.setField.mock.calls.map((c) => c[2])).toEqual([
			'Олег',
			'Олег Петрович',
		])
	})

	it('does not keep a refused text over the draft of the same answer opened again', async () => {
		let refuse!: (v: null) => void
		api.setField.mockImplementationOnce(
			() => new Promise((resolve) => (refuse = resolve))
		)
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const first = e.save()
		e.open(OWNER, 'Олег')
		refuse(null)
		await first
		expect(e.failed.value).toEqual({})
		expect(e.editing.value).toBe(OWNER)
		expect(e.draft.value).toBe('Олег')
	})
})

describe('the agent writes while the answer is open', () => {
	it('flags the agent’s text; leaving writes nothing', async () => {
		const e = editor()
		e.open(STEP, 'Замер → менеджер')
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
	})

	it('sees the agent’s text even before a watcher has run', async () => {
		const e = editor()
		e.open(STEP, 'Замер → менеджер')
		e.draft.value = 'Замер → технолог'
		api.document.value = read([{ id: 'A1', step: 'Агент', fix: '' }])
		expect(await e.save()).toBe(false)
		expect(api.setCell).not.toHaveBeenCalled()
	})

	it('takes the agent’s version without writing', async () => {
		const e = editor()
		e.open(STEP, 'Замер → менеджер')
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
		e.open(STEP, 'Замер → менеджер')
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
		e.open(STEP, 'Замер → менеджер')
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
		e.open(OWNER, 'Марина')
		api.document.value = read(undefined, { owner: ' Марина ', with: '' })
		await nextTick()
		expect(e.conflict.value).toBeNull()
	})
})

describe('opening another answer', () => {
	it('saves the open one first', async () => {
		const e = editor()
		e.open(STEP, 'Замер → менеджер')
		e.draft.value = 'Замер → технолог'
		expect(e.open(OWNER, 'Марина')).toBe(true)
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
		e.open(STEP, 'Замер → менеджер')
		e.draft.value = 'Замер → технолог'
		api.document.value = read([{ id: 'A1', step: 'Агент', fix: '' }])
		await nextTick()
		expect(e.open(OWNER, 'Марина')).toBe(false)
		expect(e.editing.value).toBe(STEP)
		expect(e.draft.value).toBe('Замер → технолог')
		expect(e.conflict.value).toBe('Агент')
		expect(api.setCell).not.toHaveBeenCalled()
	})

	it('opening the open one again keeps its draft', () => {
		const e = editor()
		e.open(STEP, 'Замер → менеджер')
		e.draft.value = 'Замер → технолог'
		expect(e.open(STEP, 'Замер → менеджер')).toBe(true)
		expect(e.draft.value).toBe('Замер → технолог')
	})

	it('refuses an answer the document does not have', () => {
		const e = editor()
		expect(e.open(answerId('handoffs', 'Z9', 'step'), '')).toBe(false)
		expect(e.open(answerId('nope', ONE_RECORD, 'x'), '')).toBe(false)
		expect(e.open('garbage', '')).toBe(false)
		expect(e.editing.value).toBeNull()
	})
})

describe('cancel', () => {
	it('is null when the text was not changed', () => {
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Марина '
		expect(e.cancel()).toBeNull()
		expect(e.editing.value).toBeNull()
		expect(e.cancel()).toBeNull()
	})

	it('offers an undo that reopens the answer with the same draft', async () => {
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const undo = e.cancel()
		expect(e.editing.value).toBeNull()
		expect(undo).not.toBeNull()
		await flushPromises()
		expect(api.setField).not.toHaveBeenCalled()
		undo!.undo()
		expect(e.editing.value).toBe(OWNER)
		expect(e.draft.value).toBe('Олег')
	})

	it('undone after the agent wrote, still shows the conflict', async () => {
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const undo = e.cancel()!
		api.document.value = read(undefined, { owner: 'Агент', with: '' })
		undo.undo()
		await nextTick()
		expect(e.conflict.value).toBe('Агент')
		expect(await e.save()).toBe(false)
		expect(api.setField).not.toHaveBeenCalled()
	})
})

describe('the open answer’s record goes', () => {
	it('closes without writing when the agent deletes the row', async () => {
		const e = editor()
		e.open(FIX2, '')
		e.draft.value = 'Звонок'
		api.document.value = read([
			{ id: 'A1', step: 'Замер → менеджер', fix: 'Чек-лист' },
		])
		await nextTick()
		expect(e.editing.value).toBeNull()
		expect(e.conflict.value).toBeNull()
		expect(e.dropped.value).toEqual({ id: FIX2, text: 'Звонок' })
		await e.save()
		expect(api.setCell).not.toHaveBeenCalled()
	})

	it('drops nothing to tell when the draft was not changed', async () => {
		const e = editor()
		e.open(FIX2, '')
		api.document.value = read([{ id: 'A1', step: '', fix: '' }])
		await nextTick()
		expect(e.editing.value).toBeNull()
		expect(e.dropped.value).toBeNull()
	})

	it('saving before the watcher ran writes nothing to the gone row', async () => {
		const e = editor()
		e.open(FIX2, '')
		e.draft.value = 'Звонок'
		api.document.value = read([{ id: 'A1', step: '', fix: '' }])
		expect(await e.save()).toBe(false)
		expect(api.setCell).not.toHaveBeenCalled()
		expect(e.editing.value).toBeNull()
		expect(e.dropped.value).toEqual({ id: FIX2, text: 'Звонок' })
	})
})

describe('another document opened', () => {
	it('closes the answer and forgets what was kept for the last one', async () => {
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		await e.save()
		e.open(STEP, 'Замер → менеджер')
		e.draft.value = 'Замер → технолог'
		api.showsOpened.value = false
		api.document.value = null
		await nextTick()
		expect(e.editing.value).toBeNull()
		expect(e.failed.value).toEqual({})
		expect(e.dropped.value).toBeNull()
		expect(api.setCell).not.toHaveBeenCalled()
	})

	it('ignores the answer to a write made for the last document', async () => {
		let refuse!: (v: null) => void
		api.setField.mockImplementationOnce(
			() => new Promise((resolve) => (refuse = resolve))
		)
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const first = e.save()
		api.showsOpened.value = false
		api.document.value = null
		await nextTick()
		api.showsOpened.value = true
		api.document.value = read()
		refuse(null)
		await first
		expect(e.failed.value).toEqual({})
	})
})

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

describe('an answer opened again before its write is answered', () => {
	it('takes a refusal read back as no agent’s change', async () => {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const first = e.save()
		e.open(OWNER, e.valueOf(OWNER, 'Олег'))
		expect(e.conflict.value).toBeNull()
		answers[0](false)
		await first
		await nextTick()
		expect(e.conflict.value).toBeNull()
		expect(e.draft.value).toBe('Олег')
		// The text the server refused is written again, not taken as saved.
		const second = e.save()
		answers[1](true)
		expect(await second).toBe(true)
		expect(api.setField).toHaveBeenLastCalledWith('deal', 'owner', 'Олег')
	})

	it('takes its own write landing as no agent’s change', async () => {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const first = e.save()
		e.open(OWNER, 'Олег')
		answers[0](true)
		await first
		api.document.value = read(undefined, { owner: 'Олег', with: '' })
		await nextTick()
		expect(e.conflict.value).toBeNull()
	})

	it('once its write is taken, writes the old text put back', async () => {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const first = e.save()
		e.open(OWNER, 'Олег')
		answers[0](true)
		await first
		e.draft.value = 'Марина'
		e.save()
		expect(api.setField).toHaveBeenLastCalledWith('deal', 'owner', 'Марина')
	})

	it('once its write is taken, sees the agent putting the old text back', async () => {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const first = e.save()
		e.open(OWNER, 'Олег')
		answers[0](true)
		await first
		api.document.value = read(undefined, { owner: 'Марина', with: '' })
		await nextTick()
		expect(e.conflict.value).toBe('Марина')
	})

	it('still sees the agent’s text written meanwhile', async () => {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const first = e.save()
		e.open(OWNER, 'Олег')
		answers[0](true)
		await first
		api.document.value = read(undefined, { owner: 'Агент', with: '' })
		await nextTick()
		expect(e.conflict.value).toBe('Агент')
	})
})

describe('the agent’s version taken while the student’s write is in flight', () => {
	it('does not bring the student’s text back when that write is refused', async () => {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const first = e.save()
		e.open(OWNER, 'Олег')
		api.document.value = read(undefined, { owner: 'Агент', with: '' })
		await nextTick()
		expect(e.conflict.value).toBe('Агент')
		e.takeAgent()
		answers[0](false, false)
		await first
		expect(e.failed.value).toEqual({})
	})
})

describe('a refused write whose read back failed too', () => {
	it('writes the text it replaced when the student puts that back', async () => {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const first = e.save()
		answers[0](false, false)
		await first
		e.open(OWNER, e.valueOf(OWNER, 'Олег'))
		e.draft.value = 'Марина'
		e.save()
		// The page shows «Олег», the server holds «Марина»: the write makes
		// them agree.
		expect(api.setField).toHaveBeenLastCalledWith('deal', 'owner', 'Марина')
	})

	it('does not retry over the agent’s text written since: the student chooses', async () => {
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		await e.save()
		api.document.value = read(undefined, { owner: 'Агент', with: '' })
		expect(await e.retry(OWNER)).toBe(false)
		expect(api.setField).toHaveBeenCalledTimes(1)
		expect(e.editing.value).toBe(OWNER)
		expect(e.draft.value).toBe('Олег')
		expect(e.conflict.value).toBe('Агент')
	})

	it('settles once the student keeps a text that is the agent’s', async () => {
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		await e.save()
		api.document.value = read(undefined, { owner: 'Агент', with: '' })
		e.open(OWNER, e.valueOf(OWNER, 'Агент'))
		e.draft.value = 'Агент'
		expect(await e.keepMine()).toBe(true)
		e.open(OWNER, 'Агент')
		expect(e.conflict.value).toBeNull()
	})

	it('is written again when the answer is reopened and left as is', async () => {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const first = e.save()
		answers[0](false, false)
		expect(await first).toBe(false)
		// The page still shows the refused text as if it were the server's.
		e.open(OWNER, e.valueOf(OWNER, 'Олег'))
		expect(e.conflict.value).toBeNull()
		const second = e.save()
		expect(api.setField).toHaveBeenCalledTimes(2)
		answers[1](true)
		expect(await second).toBe(true)
	})

	it('shows the agent’s later text as a conflict, until taken', async () => {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const first = e.save()
		answers[0](false)
		await first
		api.document.value = read(undefined, { owner: 'Агент', with: '' })
		e.open(OWNER, e.valueOf(OWNER, 'Агент'))
		expect(e.conflict.value).toBe('Агент')
		e.takeAgent()
		e.open(OWNER, 'Агент')
		expect(e.conflict.value).toBeNull()
	})
})

describe('after another document is opened', () => {
	it('an undo from the last one does nothing', async () => {
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const undo = e.cancel()!
		api.showsOpened.value = false
		api.document.value = null
		await nextTick()
		api.showsOpened.value = true
		api.document.value = read()
		undo.undo()
		expect(e.editing.value).toBeNull()
	})

	it('the text dropped with a deleted row is not the new one’s news', async () => {
		const e = editor()
		e.open(FIX2, '')
		e.draft.value = 'Звонок'
		api.document.value = read([{ id: 'A1', step: '', fix: '' }])
		await nextTick()
		expect(e.dropped.value).not.toBeNull()
		api.showsOpened.value = false
		expect(e.dropped.value).toBeNull()
	})
})

it('refuses a column the section does not have', () => {
	const e = editor()
	expect(e.open(answerId('deal', ONE_RECORD, 'nope'), '')).toBe(false)
	expect(e.open(answerId('handoffs', 'A1', 'nope'), '')).toBe(false)
	expect(e.editing.value).toBeNull()
})

describe('two writes of one answer', () => {
	// The «one» field written by hand, each write answered when the test says.
	function twoWrites() {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const first = e.save()
		e.open(OWNER, e.valueOf(OWNER, 'Олег'))
		e.draft.value = 'Цех'
		const second = e.save()
		return { answers, e, first, second }
	}

	it('the second is not sent over the agent’s text the first one’s read brought', async () => {
		const { answers, e, first, second } = twoWrites()
		answers[0](true)
		api.document.value = read(undefined, { owner: 'Агент', with: '' })
		await first
		expect(await second).toBe(false)
		expect(api.setField).toHaveBeenCalledTimes(1)
		// Kept, for the student to retry — which then asks them to choose.
		expect(e.failed.value[OWNER]).toBe('Цех')
		expect(await e.retry(OWNER)).toBe(false)
		expect(e.conflict.value).toBe('Агент')
	})

	it('the second refused retries without taking the first one’s text for the agent’s', async () => {
		const { answers, e, first, second } = twoWrites()
		answers[0](true)
		await first
		await flushPromises()
		answers[1](false)
		await second
		// The read back brings what the first wrote.
		api.document.value = read(undefined, { owner: 'Олег', with: '' })
		expect(e.failed.value[OWNER]).toBe('Цех')
		const again = e.retry(OWNER)
		expect(e.editing.value).toBeNull()
		answers[2](true)
		expect(await again).toBe(true)
	})

	it('reopened while the second waits, opens on the second’s text', async () => {
		const { answers, e, first, second } = twoWrites()
		e.open(OWNER, e.valueOf(OWNER, 'Олег'))
		expect(e.draft.value).toBe('Цех')
		answers[0](true)
		await first
		await flushPromises()
		answers[1](true)
		await second
		await e.save()
		expect(api.setField).toHaveBeenCalledTimes(2)
	})

	it('a write that waited is not taken as saved when another document opened', async () => {
		const { answers, e, first, second } = twoWrites()
		api.showsOpened.value = false
		answers[0](true)
		await first
		expect(await second).toBe(false)
		expect(e.failed.value).toEqual({})
	})
})

it('puts the old text back over a write in flight, even when a read shows it already', async () => {
	const answers = optimisticOwner()
	const e = editor()
	e.open(OWNER, 'Марина')
	e.draft.value = 'Олег'
	const first = e.save()
	// A read begun before the write lands after it shows: the old text.
	api.document.value = read(undefined, { owner: 'Марина', with: '' })
	e.open(OWNER, e.valueOf(OWNER, 'Марина'))
	e.draft.value = 'Марина'
	e.save()
	answers[0](true)
	await first
	await flushPromises()
	expect(api.setField).toHaveBeenLastCalledWith('deal', 'owner', 'Марина')
})

it('retries over a server text with spaces around it', async () => {
	api.document.value = read(undefined, { owner: ' Марина ', with: '' })
	api.setField.mockResolvedValueOnce(null)
	const e = editor()
	e.open(OWNER, ' Марина ')
	e.draft.value = 'Олег'
	await e.save()
	expect(await e.retry(OWNER)).toBe(true)
	expect(api.setField).toHaveBeenCalledTimes(2)
})

describe('cancel of an answer with a write of its own unconfirmed', () => {
	it('is null when reopened in flight and left as is', () => {
		optimisticOwner()
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		e.save()
		e.open(OWNER, e.valueOf(OWNER, 'Олег'))
		expect(e.cancel()).toBeNull()
	})

	it('offers an undo when it gives up a refused text', async () => {
		api.setField.mockResolvedValueOnce(null)
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		await e.save()
		e.open(OWNER, e.valueOf(OWNER, 'Марина'))
		const undo = e.cancel()
		expect(undo).not.toBeNull()
		undo!.undo()
		expect(e.draft.value).toBe('Олег')
	})
})

describe('writes queued and replaced', () => {
	it('a draft never sent does not explain the agent writing the same text', async () => {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const first = e.save()
		e.open(OWNER, e.valueOf(OWNER, 'Олег'))
		e.draft.value = 'Цех'
		const second = e.save()
		e.open(OWNER, 'Цех')
		e.draft.value = 'Склад'
		const third = e.save()
		answers[0](true)
		api.document.value = read(undefined, { owner: 'Цех', with: '' })
		await Promise.all([first, second])
		expect(await third).toBe(false)
		expect(api.setField).toHaveBeenCalledTimes(1)
	})

	it('an earlier write taken becomes what the agent is measured against', async () => {
		const answers = optimisticOwner()
		const e = editor()
		e.open(OWNER, 'Марина')
		e.draft.value = 'Олег'
		const first = e.save()
		e.open(OWNER, e.valueOf(OWNER, 'Олег'))
		e.draft.value = 'Цех'
		const second = e.save()
		answers[0](true)
		await first
		await flushPromises()
		answers[1](false, false)
		await second
		// The agent puts the text the student replaced back.
		api.document.value = read(undefined, { owner: 'Марина', with: '' })
		expect(await e.retry(OWNER)).toBe(false)
		expect(e.conflict.value).toBe('Марина')
	})
})

it('waits for the student’s write in flight before taking the agent’s version', async () => {
	const answers = optimisticOwner()
	const e = editor()
	e.open(OWNER, 'Марина')
	e.draft.value = 'Олег'
	const first = e.save()
	e.open(OWNER, 'Олег')
	api.document.value = read(undefined, { owner: 'Агент', with: '' })
	expect(e.conflict.value).toBe('Агент')
	// The write is sent: it may still land over the agent's text.
	expect(e.takeAgent()).toBe(false)
	expect(e.editing.value).toBe(OWNER)
	answers[0](false)
	await first
	api.document.value = read(undefined, { owner: 'Агент', with: '' })
	expect(e.takeAgent()).toBe(true)
	expect(e.editing.value).toBeNull()
})

it('a refused text given up by cancel does not haunt the next open', async () => {
	api.setField.mockResolvedValueOnce(null)
	const e = editor()
	e.open(OWNER, 'Марина')
	e.draft.value = 'Олег'
	await e.save()
	e.open(OWNER, e.valueOf(OWNER, 'Марина'))
	const undo = e.cancel()!
	api.document.value = read(undefined, { owner: 'Агент', with: '' })
	e.open(OWNER, e.valueOf(OWNER, 'Агент'))
	expect(e.conflict.value).toBeNull()
	expect(await e.save()).toBe(true)
	expect(api.setField).toHaveBeenCalledTimes(1)
	// Undone, the given-up text comes back measured as before.
	undo.undo()
	expect(e.draft.value).toBe('Олег')
	expect(e.conflict.value).toBe('Агент')
})

it('a refused text whose row the agent deleted is handed over as dropped', async () => {
	let refuse!: (v: null) => void
	api.setCell.mockImplementationOnce(
		() => new Promise((resolve) => (refuse = resolve))
	)
	const e = editor()
	e.open(FIX2, '')
	e.draft.value = 'Звонок'
	const first = e.save()
	e.open(FIX2, 'Звонок')
	api.document.value = read([{ id: 'A1', step: '', fix: '' }])
	await nextTick()
	expect(e.editing.value).toBeNull()
	refuse(null)
	await first
	expect(e.failed.value).toEqual({})
	expect(e.dropped.value).toEqual({ id: FIX2, text: 'Звонок' })
})

it('an older write refused does not replace the newer draft dropped with its row', async () => {
	let refuse!: (v: null) => void
	api.setCell.mockImplementationOnce(
		() => new Promise((resolve) => (refuse = resolve))
	)
	const e = editor()
	e.open(FIX2, '')
	e.draft.value = 'Звонок'
	const first = e.save()
	e.open(FIX2, 'Звонок')
	e.draft.value = 'Звонок в цех'
	api.document.value = read([{ id: 'A1', step: '', fix: '' }])
	await nextTick()
	refuse(null)
	await first
	expect(e.dropped.value).toEqual({ id: FIX2, text: 'Звонок в цех' })
})

it('an undo after the write in flight was taken measures against what it wrote', async () => {
	const answers = optimisticOwner()
	const e = editor()
	e.open(OWNER, 'Марина')
	e.draft.value = 'Олег'
	const first = e.save()
	e.open(OWNER, e.valueOf(OWNER, 'Олег'))
	e.draft.value = 'Цех'
	const undo = e.cancel()!
	answers[0](true)
	await first
	// The agent puts the text the student replaced back.
	api.document.value = read(undefined, { owner: 'Марина', with: '' })
	undo.undo()
	expect(e.draft.value).toBe('Цех')
	expect(e.conflict.value).toBe('Марина')
})

it('«keep mine» queued behind a write still holds against the agent’s text', async () => {
	const answers = optimisticOwner()
	const e = editor()
	e.open(OWNER, 'Марина')
	e.draft.value = 'Олег'
	const first = e.save()
	e.open(OWNER, e.valueOf(OWNER, 'Олег'))
	e.draft.value = 'Цех'
	api.document.value = read(undefined, { owner: 'Агент', with: '' })
	expect(e.conflict.value).toBe('Агент')
	const kept = e.keepMine()
	answers[0](true)
	// The read back: the agent's text landed after the first write.
	api.document.value = read(undefined, { owner: 'Агент', with: '' })
	await first
	await flushPromises()
	expect(api.setField).toHaveBeenLastCalledWith('deal', 'owner', 'Цех')
	answers[1](true)
	expect(await kept).toBe(true)
})

it('an earlier «keep mine» does not approve the agent’s text coming back later', async () => {
	api.setField.mockResolvedValue(null)
	const e = editor()
	e.open(OWNER, 'Марина')
	e.draft.value = 'Олег'
	api.document.value = read(undefined, { owner: 'X', with: '' })
	await e.keepMine()
	api.document.value = read(undefined, { owner: 'Y', with: '' })
	e.open(OWNER, e.valueOf(OWNER, 'Y'))
	expect(e.conflict.value).toBe('Y')
	await e.keepMine()
	api.document.value = read(undefined, { owner: 'X', with: '' })
	expect(await e.retry(OWNER)).toBe(false)
	expect(e.conflict.value).toBe('X')
})

it('a refused text shown as the server’s is written, even after a cancel', async () => {
	const answers = optimisticOwner()
	const e = editor()
	e.open(OWNER, 'Марина')
	e.draft.value = 'Олег'
	const first = e.save()
	answers[0](false, false)
	await first
	e.open(OWNER, e.valueOf(OWNER, 'Олег'))
	e.cancel()
	// The page still shows «Олег» as the answer; the server holds «Марина».
	e.open(OWNER, e.valueOf(OWNER, 'Олег'))
	e.save()
	expect(api.setField).toHaveBeenCalledTimes(2)
})

it('a refused text whose row the agent deletes later is handed over as dropped', async () => {
	api.setCell.mockResolvedValueOnce(null)
	const e = editor()
	e.open(FIX2, '')
	e.draft.value = 'Звонок'
	await e.save()
	expect(e.failed.value[FIX2]).toBe('Звонок')
	api.document.value = read([{ id: 'A1', step: '', fix: '' }])
	await nextTick()
	expect(e.failed.value).toEqual({})
	expect(e.dropped.value).toEqual({ id: FIX2, text: 'Звонок' })
})

it('«keep mine» on a row just deleted hands the draft over as dropped', async () => {
	const e = editor()
	e.open(FIX2, '')
	e.draft.value = 'Звонок'
	api.document.value = read([{ id: 'A1', step: '', fix: '' }])
	expect(await e.keepMine()).toBe(false)
	expect(e.dropped.value).toEqual({ id: FIX2, text: 'Звонок' })
})
