import { ref, watch, type Ref } from 'vue'

/**
 * «Hints» on the course document (learning-services#975). The sheet reads
 * clean — the answers and the next question; the hints add the document's
 * own words beside them: what each section is for, what the document is for.
 *
 * The student's choice is kept in this browser, for every document: it is
 * how they like to read the sheet, not a fact of one document. Until they
 * choose, a document opened empty has the hints on — the one about to start
 * it needs to know what its sections are for — and one already started has
 * them off. Logging out clears the choice with the rest of the site's data
 * (`browserData`).
 */

/** Where the choice is kept: `'on'` or `'off'`, nothing until made. */
export const HINTS_KEY = 'lms-document-hints'

function stored(): boolean | null {
	try {
		const value = localStorage.getItem(HINTS_KEY)
		return value === 'on' ? true : value === 'off' ? false : null
	} catch {
		// Site data blocked: no choice kept, the default every time.
		return null
	}
}

/**
 * `openedEmpty` is the page's: whether the document it shows opened with
 * nothing written. It is settled as the document opens, so the default does
 * not change under the student as they write the first answer.
 */
export function useDocumentHints(openedEmpty: Readonly<Ref<boolean>>) {
	const on = ref(stored() ?? openedEmpty.value)

	// Another document opened on the same page: its own default, unless the
	// student has chosen since.
	watch(openedEmpty, (empty) => {
		on.value = stored() ?? empty
	})

	function toggle() {
		on.value = !on.value
		try {
			localStorage.setItem(HINTS_KEY, on.value ? 'on' : 'off')
		} catch {}
	}

	return { on, toggle }
}
