import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { reactive } from 'vue'

const { passthrough, outline } = vi.hoisted(() => ({
	passthrough: { template: `<div><slot /></div>` },
	outline: { data: null as unknown, reload: () => {} },
}))

vi.mock('frappe-ui', () => ({
	Alert: {
		props: ['title', 'description'],
		template: `<div class="alert">{{ title }} {{ description }}</div>`,
	},
	Button: { template: `<button><slot name="prefix" /><slot /></button>` },
	Tooltip: passthrough,
	call: vi.fn(),
	createResource: (opts: { url: string }) =>
		opts.url.endsWith('get_course_outline') ? outline : { submit: vi.fn(), fetch: vi.fn(() => Promise.resolve()) },
	toast: { success: vi.fn(), warning: vi.fn() },
}))
vi.mock('@framework/ui/telemetry/index', () => ({
	useTelemetry: () => ({ capture: vi.fn() }),
}))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/components/CertificationLinks.vue', () => ({
	default: { render: () => null },
}))
vi.mock('@/components/VideoPreview.vue', () => ({
	default: { render: () => null },
}))

import CourseCardOverlay from '@/components/CourseCardOverlay.vue'

const mountWith = (data: Record<string, unknown>, outlineData: unknown) => {
	outline.data = outlineData
	return mount(CourseCardOverlay, {
		props: {
			course: reactive({ data: { name: 'COURSE-1', ...data } }),
		} as never,
		global: {
			provide: { $user: { data: { name: 'learner@example.com' } } },
			mocks: { __: globalThis.__ },
			stubs: { 'router-link': passthrough },
		},
	})
}

// High Time: where a student is in the course comes from the course map, not
// from the outline; courseCardAgentEntry.test.ts covers it.

// Guards the self-learning-off message overflowing the side card as a one-line
// badge. Added on quiz-no-access-message.
describe('a course without self-enrollment', () => {
	it('tells the learner to ask the administrator', () => {
		const wrapper = mountWith({ disable_self_learning: 1 }, [])

		expect(wrapper.find('.alert').exists()).toBe(true)
		expect(wrapper.text()).toContain(
			'Contact the Administrator to enroll for this course'
		)
	})
})
