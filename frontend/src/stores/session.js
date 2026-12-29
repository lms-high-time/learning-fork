import { defineStore } from 'pinia'
import { createResource } from 'frappe-ui'
import { usersStore } from './user'
import { clearBrowserData } from '@/utils/browserData'
import { forgetContinuePanelClosed } from '@/utils/continuePanel'
import { computed, reactive, ref } from 'vue'

export const sessionStore = defineStore('lms-session', () => {
	let { userResource } = usersStore()
	const brand = reactive({})

	function sessionUser() {
		let cookies = new URLSearchParams(document.cookie.split('; ').join('&'))
		let _sessionUser = cookies.get('user_id')
		if (_sessionUser === 'Guest') {
			_sessionUser = null
		} else {
			userResource.reload()
		}
		return _sessionUser
	}

	let user = ref(sessionUser())
	const isLoggedIn = computed(() => !!user.value)

	const logout = createResource({
		url: 'logout',
		async onSuccess() {
			userResource.reset()
			user.value = null
			// A closed continue-your-course panel comes back on the next sign-in.
			forgetContinuePanelClosed()
			// Before navigating: once the page unloads, the cleanup cannot finish.
			await clearBrowserData()
			// To the site root rather than a reload: the page the visitor was on is
			// usually not browsable by a guest, and a reload left them looking at
			// an access error.
			window.location.href = '/'
		},
	})

	const branding = createResource({
		url: 'lms.lms.api.get_branding',
		cache: 'brand',
		auto: true,
		onSuccess(data) {
			brand.name = data.app_name
			brand.logo = data.app_logo
			brand.favicon =
				data.favicon?.file_url || '/assets/lms/frontend/learning.svg'
		},
	})

	return {
		user,
		isLoggedIn,
		logout,
		brand,
		branding,
	}
})
