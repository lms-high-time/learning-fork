import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import type { OneBlock } from '@/utils/documentTable'
import { ONE_RECORD } from '@/utils/documentView'

// learning-services#920: the answer editor against the real `useDocument`,
// with only the server stubbed — the way `documentLive.test.ts` stubs it.

// The document on the server: the student's «one» section.
const server = vi.hoisted(() => ({
	version: 1,
	owner: 'Марина',
	// The next write's answer: taken, or refused like `update_artifact` does.
	refuse: false,
}))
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
	// A copy each read, as over the wire.
	const read = () => ({
		ok: true,
		data: {
			course: 'c1',
			artifact: 'plan',
			title: 'План',
			version: server.version,
			modified: `v${server.version}`,
			blocks: [
				{
					key: 'deal',
					title: 'Договорённость',
					lesson: null,
					rows: 'one',
					columns: [{ key: 'owner', title: 'Кто отвечает', required: true }],
					values: { owner: server.owner },
				},
			],
		},
	})
	return {
		call: (...args: unknown[]) => call(...args),
		toast: { error: vi.fn() },
		createResource: () => {
			const resource = reactive({
				data: read() as unknown,
				reload: async () => (resource.data = read()),
				setData: (data: unknown) => (resource.data = data),
			})
			return resource
		},
	}
})

import { useDocument } from '@/composables/useDocument'
import { answerId, useAnswerEditor } from '@/composables/useAnswerEditor'

const OWNER = answerId('deal', ONE_RECORD, 'owner')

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
	let doc!: ReturnType<typeof useDocument>
	let editor!: ReturnType<typeof useAnswerEditor>
	const Host = defineComponent({
		setup() {
			doc = useDocument(ref('c1'), ref('plan'))
			editor = useAnswerEditor(doc)
			return () => h('div')
		},
	})
	mount(Host, { global: { provide: { $socket: socket } } })
	await flushPromises()
	const shown = () => (doc.document.value?.blocks[0] as OneBlock).values.owner
	// The agent writes over MCP; the page hears of it by the socket.
	const agentWrites = async (owner: string) => {
		server.owner = owner
		server.version++
		socket.emit('artifact_updated', { course: 'c1', artifact: 'plan' })
		await flushPromises()
	}
	return { doc, editor, shown, agentWrites }
}

enableAutoUnmount(afterEach)

beforeEach(() => {
	server.version = 1
	server.owner = 'Марина'
	server.refuse = false
	call.mockReset()
	call.mockImplementation(
		async (_method: string, params: { fields?: Record<string, string> }) => {
			if (server.refuse) return { ok: false, error: { message: 'Нет связи' } }
			if (params.fields?.owner !== undefined) server.owner = params.fields.owner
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
		expect(editor.open(OWNER, shown() ?? '')).toBe(true)
		editor.draft.value = 'Олег'
		const saving = editor.save()
		// Shown at once, the answer locked until its write is read back.
		expect(shown()).toBe('Олег')
		expect(editor.isSaving(OWNER)).toBe(true)
		expect(editor.open(OWNER, 'Олег')).toBe(false)
		expect(await saving).toBe(true)
		expect(call).toHaveBeenCalledWith(
			'lms_frappe_app.api.student.update_artifact',
			expect.objectContaining({ key: 'deal', fields: { owner: 'Олег' } })
		)
		expect(server.owner).toBe('Олег')
		expect(shown()).toBe('Олег')
		expect(editor.isSaving(OWNER)).toBe(false)
		expect(doc.lastWrite.value?.ok).toBe(true)
	})

	it('the agent writes the open answer: conflict, then «keep mine»', async () => {
		const { editor, shown, agentWrites } = await page()
		editor.open(OWNER, shown() ?? '')
		editor.draft.value = 'Олег'
		await agentWrites('Агент')
		expect(shown()).toBe('Агент')
		expect(editor.conflict.value).toBe('Агент')
		expect(await editor.save()).toBe(false)
		expect(call).not.toHaveBeenCalled()
		expect(await editor.keepMine()).toBe(true)
		expect(server.owner).toBe('Олег')
		expect(shown()).toBe('Олег')
		expect(editor.editing.value).toBeNull()
	})

	it('a refused write keeps the student’s text over the rolled-back answer', async () => {
		const { editor, shown } = await page()
		server.refuse = true
		editor.open(OWNER, shown() ?? '')
		editor.draft.value = 'Олег'
		expect(await editor.save()).toBe(false)
		// The read back put the server's text again; the student's stays shown.
		expect(shown()).toBe('Марина')
		expect(editor.valueOf(OWNER, shown() ?? '')).toBe('Олег')
		server.refuse = false
		expect(await editor.retry(OWNER)).toBe(true)
		expect(server.owner).toBe('Олег')
		expect(editor.failed.value).toEqual({})
	})
})
