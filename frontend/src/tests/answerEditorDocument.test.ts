import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import type { OneBlock } from '@/utils/documentTable'
import { ONE_RECORD } from '@/utils/documentView'

// learning-services#920: the answer editor against the real `useDocument`.
// Only the server is stubbed, with the same resource stub as
// `documentLive.test.ts`: a read lands when its request ends, a failed read
// leaves the data as it was and goes to `onError`, and each read answers
// for the document it was made for.

// The document on the server: the student's «one» section.
const server = vi.hoisted(() => ({
	version: 1,
	values: { owner: 'Марина', with: '' } as Record<string, string>,
	// Whether the next writes are refused, as `update_artifact` refuses.
	refuse: false,
}))
const reload = vi.fn()
const call = vi.fn()
vi.mock('@/stores/session', () => ({
	sessionStore: () => ({ isLoggedIn: true }),
}))
vi.mock('@/stores/space', () => ({
	PERSONAL: 'personal',
	useSpace: () => ({
		load: () => Promise.resolve(),
		paramFor: () => 'personal',
	}),
}))
vi.mock('frappe-ui', async () => {
	const { reactive } = await vi.importActual<typeof import('vue')>('vue')
	// A copy each read, as over the wire: an edit on screen is not the
	// server's.
	const read = (params?: { artifact?: string }) => ({
		ok: true,
		data: {
			course: 'c1',
			artifact: params?.artifact,
			title: 'План',
			version: server.version,
			modified: `v${server.version}`,
			blocks: [
				{
					key: 'deal',
					title: 'Договорённость',
					lesson: null,
					rows: 'one',
					columns: [
						{ key: 'owner', title: 'Кто отвечает', required: true },
						{ key: 'with', title: 'С кем', required: true },
					],
					values: { ...server.values },
				},
			],
		},
	})
	return {
		call: (...args: unknown[]) => call(...args),
		toast: { error: vi.fn() },
		createResource: (options: {
			onError?: (e: unknown) => void
			makeParams: () => { artifact: string }
		}) => {
			const resource = reactive({
				data: read(options.makeParams()) as unknown,
				reload: async () => {
					const params = options.makeParams()
					try {
						await reload()
					} catch (error) {
						options.onError?.(error)
						throw error
					}
					resource.data = read(params)
					return resource.data
				},
				setData: (data: unknown) => (resource.data = data),
			})
			return resource
		},
	}
})

import { useDocument } from '@/composables/useDocument'
import {
	answerId,
	FRESH_READ_WAIT_MS,
	useAnswerEditor,
} from '@/composables/useAnswerEditor'

const OWNER = answerId('deal', ONE_RECORD, 'owner')
const WITH = answerId('deal', ONE_RECORD, 'with')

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

// The page: the document and its editor, the first read done.
async function page() {
	const socket = socketStub()
	const artifact = ref('plan')
	let doc!: ReturnType<typeof useDocument>
	let editor!: ReturnType<typeof useAnswerEditor>
	const Host = defineComponent({
		setup() {
			doc = useDocument(ref('c1'), artifact)
			editor = useAnswerEditor(doc)
			return () => h('div')
		},
	})
	mount(Host, { global: { provide: { $socket: socket } } })
	await flushPromises()
	reload.mockClear()
	const shown = (key = 'owner') =>
		(doc.document.value?.blocks[0] as OneBlock | undefined)?.values[key]
	// The agent writes over MCP; the page hears of it by the socket.
	const agentWrites = async (owner: string) => {
		server.values.owner = owner
		server.version++
		socket.emit('artifact_updated', { course: 'c1', artifact: 'plan' })
		await flushPromises()
	}
	return { doc, editor, shown, agentWrites, artifact }
}

enableAutoUnmount(afterEach)

beforeEach(() => {
	server.version = 1
	server.values = { owner: 'Марина', with: '' }
	server.refuse = false
	reload.mockReset()
	call.mockReset()
	call.mockImplementation(
		async (_method: string, params: { fields?: Record<string, string> }) => {
			if (server.refuse) return { ok: false, error: { message: 'Нет связи' } }
			Object.assign(server.values, params.fields)
			server.version++
			return {
				ok: true,
				data: {
					blocks_total: 1,
					blocks_filled: 1,
					created: [],
					empty_cells: [],
				},
			}
		}
	)
	vi.stubGlobal('__', (s: string) => s)
})

describe('the answer editor on the real document', () => {
	it('opens, types, saves: the server takes it and the page shows it', async () => {
		const { doc, editor, shown } = await page()
		expect(editor.open(OWNER)).toBe(true)
		editor.draft.value = 'Олег'
		const saving = editor.save()
		// Shown at once, the answer locked until its write is read back.
		expect(editor.valueOf(OWNER, shown() ?? '')).toBe('Олег')
		expect(editor.isSaving(OWNER)).toBe(true)
		expect(editor.open(OWNER)).toBe(false)
		expect(await saving).toBe(true)
		expect(call).toHaveBeenCalledWith(
			'lms_frappe_app.api.student.update_artifact',
			expect.objectContaining({ key: 'deal', fields: { owner: 'Олег' } })
		)
		expect(call).toHaveBeenCalledTimes(1)
		// One read before the write, for what the agent wrote meanwhile; one
		// after it.
		expect(reload).toHaveBeenCalledTimes(2)
		expect(server.values.owner).toBe('Олег')
		expect(shown()).toBe('Олег')
		expect(editor.isSaving(OWNER)).toBe(false)
		expect(doc.lastWrite.value?.ok).toBe(true)
	})

	it('the agent writes the open answer: conflict, then «keep mine»', async () => {
		const { editor, shown, agentWrites } = await page()
		editor.open(OWNER)
		editor.draft.value = 'Олег'
		await agentWrites('Агент')
		expect(shown()).toBe('Агент')
		expect(editor.conflict.value).toBe('Агент')
		expect(await editor.save()).toBe(false)
		expect(call).not.toHaveBeenCalled()
		expect(await editor.keepMine()).toBe(true)
		expect(server.values.owner).toBe('Олег')
		expect(shown()).toBe('Олег')
		expect(editor.editing.value).toBeNull()
	})

	// The socket's event may come late, or not at all: the save reads the
	// document once more before it writes.
	it('the agent wrote the open answer with no event: save shows the conflict, writes nothing', async () => {
		const { editor, shown } = await page()
		editor.open(OWNER)
		editor.draft.value = 'Олег'
		server.values.owner = 'Агент'
		server.version++
		expect(await editor.save()).toBe(false)
		expect(call).not.toHaveBeenCalled()
		expect(server.values.owner).toBe('Агент')
		// Open again, both versions on screen for the student to choose.
		expect(editor.editing.value).toBe(OWNER)
		expect(editor.draft.value).toBe('Олег')
		expect(editor.conflict.value).toBe('Агент')
		expect(shown()).toBe('Агент')
		expect(await editor.keepMine()).toBe(true)
		expect(server.values.owner).toBe('Олег')
	})

	it('«keep mine» reads again too: the agent’s newer text is a conflict again', async () => {
		const { editor, agentWrites } = await page()
		editor.open(OWNER)
		editor.draft.value = 'Олег'
		await agentWrites('Агент')
		expect(editor.conflict.value).toBe('Агент')
		// The agent writes once more; the event has not come.
		server.values.owner = 'Агент 2'
		server.version++
		expect(await editor.keepMine()).toBe(false)
		expect(call).not.toHaveBeenCalled()
		expect(editor.editing.value).toBe(OWNER)
		expect(editor.conflict.value).toBe('Агент 2')
		expect(await editor.keepMine()).toBe(true)
		expect(call).toHaveBeenCalledTimes(1)
		expect(server.values.owner).toBe('Олег')
	})

	it('the agent wrote while another answer opened: the text is kept to try again', async () => {
		const { editor } = await page()
		editor.open(OWNER)
		editor.draft.value = 'Олег'
		server.values.owner = 'Агент'
		server.version++
		// The student opens the next answer: the first one saves as it goes.
		expect(editor.open(WITH)).toBe(true)
		await flushPromises()
		expect(call).not.toHaveBeenCalled()
		expect(editor.editing.value).toBe(WITH)
		expect(editor.failed.value).toEqual({ [OWNER]: 'Олег' })
		// «Try again» opens it in conflict with the agent's text.
		editor.cancel()
		expect(await editor.retry(OWNER)).toBe(false)
		expect(editor.editing.value).toBe(OWNER)
		expect(editor.conflict.value).toBe('Агент')
	})

	it('a read before the save that hangs holds the write only so long', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		try {
			const { editor } = await page()
			editor.open(OWNER)
			editor.draft.value = 'Олег'
			reload.mockReturnValueOnce(new Promise(() => {}))
			const saving = editor.save()
			await vi.advanceTimersByTimeAsync(FRESH_READ_WAIT_MS - 1)
			expect(call).not.toHaveBeenCalled()
			await vi.advanceTimersByTimeAsync(1)
			expect(call).toHaveBeenCalledTimes(1)
			expect(server.values.owner).toBe('Олег')
			// The write's own read back waits behind the hung one: «Saving…»
			// stays, but the server has the text.
			expect(editor.isSaving(OWNER)).toBe(true)
			void saving
		} finally {
			vi.useRealTimers()
		}
	})

	it('a read before the save that fails does not hold the save: it writes as before', async () => {
		const { editor, shown } = await page()
		editor.open(OWNER)
		editor.draft.value = 'Олег'
		reload.mockRejectedValueOnce(new Error('offline'))
		const saving = editor.save()
		// The student's text, not the old one, while the save is on its way.
		expect(editor.valueOf(OWNER, shown() ?? '')).toBe('Олег')
		expect(editor.isSaving(OWNER)).toBe(true)
		expect(await saving).toBe(true)
		expect(call).toHaveBeenCalledTimes(1)
		expect(server.values.owner).toBe('Олег')
	})

	it('a refused write keeps the student’s text over the rolled-back answer', async () => {
		const { editor, shown } = await page()
		server.refuse = true
		editor.open(OWNER)
		editor.draft.value = 'Олег'
		expect(await editor.save()).toBe(false)
		// The read back put the server's text again; the student's stays shown.
		expect(shown()).toBe('Марина')
		expect(editor.valueOf(OWNER, shown() ?? '')).toBe('Олег')
		server.refuse = false
		expect(await editor.retry(OWNER)).toBe(true)
		expect(server.values.owner).toBe('Олег')
		expect(editor.failed.value).toEqual({})
	})

	it('a refused write whose roll-back fails: the refused text is written, not taken as saved', async () => {
		const { editor, shown } = await page()
		server.refuse = true
		// The read before the write lands; both reads of the roll-back fail.
		reload.mockResolvedValueOnce(undefined)
		reload.mockRejectedValueOnce(new Error('offline'))
		reload.mockRejectedValueOnce(new Error('offline'))
		editor.open(OWNER)
		editor.draft.value = 'Олег'
		expect(await editor.save()).toBe(false)
		// The screen still shows the refused text as the answer.
		expect(shown()).toBe('Олег')
		expect(server.values.owner).toBe('Марина')
		server.refuse = false
		// Opened and left as it is, the answer is written.
		editor.open(OWNER)
		expect(editor.draft.value).toBe('Олег')
		expect(editor.conflict.value).toBeNull()
		expect(await editor.save()).toBe(true)
		expect(server.values.owner).toBe('Олег')
	})

	it('another document opened forgets the open draft and the kept texts', async () => {
		const { doc, editor, artifact } = await page()
		server.refuse = true
		editor.open(WITH)
		editor.draft.value = 'Цех'
		await editor.save()
		expect(editor.failed.value).toEqual({ [WITH]: 'Цех' })
		editor.open(OWNER)
		editor.draft.value = 'Олег'
		artifact.value = 'other'
		expect(doc.showsOpened.value).toBe(false)
		expect(editor.editing.value).toBeNull()
		expect(editor.failed.value).toEqual({})
		await flushPromises()
		expect(doc.showsOpened.value).toBe(true)
		expect(doc.document.value?.artifact).toBe('other')
		// Nothing of the last document's draft was sent.
		expect(call).toHaveBeenCalledTimes(1)
		expect(editor.open(OWNER)).toBe(true)
		expect(editor.draft.value).toBe('Марина')
	})

	it('a second answer’s write lands while the first one’s read back waits', async () => {
		const { editor, shown } = await page()
		let readDone!: () => void
		// The read before the first write lands; its read back waits.
		reload.mockResolvedValueOnce(undefined)
		reload.mockReturnValueOnce(new Promise<void>((r) => (readDone = r)))
		editor.open(OWNER)
		editor.draft.value = 'Олег'
		const first = editor.save()
		await flushPromises()
		// The first write is taken; its read back is in flight.
		expect(server.values.owner).toBe('Олег')
		expect(editor.isSaving(OWNER)).toBe(true)
		expect(editor.open(WITH)).toBe(true)
		editor.draft.value = 'Цех'
		const second = editor.save()
		await flushPromises()
		// Its read before the write waits behind the first one's read back.
		expect(server.values.with).toBe('')
		expect(editor.isSaving(WITH)).toBe(true)
		expect(editor.valueOf(WITH, '')).toBe('Цех')
		readDone()
		expect(await first).toBe(true)
		expect(await second).toBe(true)
		expect(shown('owner')).toBe('Олег')
		expect(shown('with')).toBe('Цех')
		expect(editor.isSaving(OWNER)).toBe(false)
		expect(editor.isSaving(WITH)).toBe(false)
		expect(editor.failed.value).toEqual({})
		// Neither answer takes the other's write for the agent's.
		editor.open(OWNER)
		expect(editor.conflict.value).toBeNull()
	})
})
