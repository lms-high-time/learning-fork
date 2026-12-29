import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'

vi.stubGlobal('__', (text: string) => text)

const { passthrough, shown } = vi.hoisted(() => {
	window.matchMedia ??= (() => ({
		matches: false,
		addEventListener: () => {},
		removeEventListener: () => {},
	})) as unknown as typeof window.matchMedia
	return {
		passthrough: { template: `<div><slot /></div>` },
		shown: { tab: 'overview' },
	}
})

vi.mock('@/stores/settings', () => ({ useSettings: () => ({}) }))
vi.mock('@/stores/user', () => ({ usersStore: () => ({ userResource: {} }) }))
vi.mock('@/stores/session', () => ({ sessionStore: () => ({ brand: {} }) }))

// frappe-ui's Button renders a RouterLink for `route`, which resolves it during
// render. Doing the same here is what makes an unresolvable route throw.
vi.mock('frappe-ui', async () => {
	const { RouterLink } = await import('vue-router')
	const { defineComponent, h } = await import('vue')
	return {
		createResource: () => ({ data: null, loading: false, reload: vi.fn() }),
		usePageMeta: vi.fn(),
		toast: { success: vi.fn(), error: vi.fn() },
		Badge: passthrough,
		Button: defineComponent({
			props: ['route'],
			setup(props, { slots }) {
				return () =>
					props.route
						? h(RouterLink, { to: props.route }, slots)
						: h('button', slots.default?.())
			},
		}),
		Dropdown: passthrough,
		Tooltip: passthrough,
	}
})
vi.mock('@framework/ui/telemetry/index', () => ({
	useTelemetry: () => ({ capture: vi.fn() }),
}))
vi.mock('@framework/ui/components/Onboarding/index', () => ({
	useOnboarding: () => ({ updateOnboardingStep: vi.fn() }),
}))

const { stub } = vi.hoisted(() => ({
	stub: () => ({ default: { render: () => null } }),
}))
vi.mock('@/components/Layouts/TabbedDetailPage.vue', () => ({
	default: {
		setup(
			_: unknown,
			{
				slots,
				expose,
			}: { slots: Record<string, Function>; expose: (api: object) => void }
		) {
			expose({ instanceFor: () => ({ isDirty: false }) })
			return () => [
				slots.actions?.({ tab: { key: shown.tab } }),
				slots[`tab-body-${shown.tab}`]?.(),
			]
		},
	},
}))
vi.mock('@/pages/Courses/CourseEditor.vue', stub)
vi.mock('@/pages/Courses/CourseOverview.vue', stub)
vi.mock('@/pages/Courses/CourseDashboard.vue', stub)
vi.mock('@/pages/Courses/CourseForm.vue', stub)
vi.mock('@/components/SkeletonLoader.vue', stub)
vi.mock('@/components/LessonHelp.vue', stub)
vi.mock('@/components/ShortcutTooltip.vue', stub)
vi.mock('@/components/HeaderButton.vue', stub)

import CourseDetail from '@/pages/Courses/CourseDetail.vue'

// Upstream publishes from the settings tab, we also publish from the overview:
// each tab gets one button, never both.
describe('the publish button', () => {
	it.each([
		['overview', 1],
		['settings', 1],
		['editor', 0],
		['dashboard', 0],
	])('on the %s tab is shown %i time(s)', async (tab, count) => {
		shown.tab = tab
		const router = createRouter({
			history: createMemoryHistory(),
			routes: [
				{
					path: '/courses/:courseName',
					name: 'CourseDetail',
					component: { render: () => null },
				},
			],
		})
		await router.push('/courses/COURSE-1')
		const wrapper = mount(CourseDetail, {
			props: { courseName: 'COURSE-1' },
			global: {
				plugins: [router],
				provide: {
					$user: { data: { name: 'mod@example.com', is_moderator: true } },
				},
				mocks: { __: (text: string) => text },
			},
		})
		await flushPromises()
		const publish = wrapper
			.findAll('button')
			.filter((button) => button.text() === 'Publish')
		expect(publish).toHaveLength(count)
	})
})
