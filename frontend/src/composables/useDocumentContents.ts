import { computed, type ComputedRef } from 'vue'
import { useScreenSize } from '@/utils/composables'

/**
 * Below this width the course document's contents leave the side of the page
 * and slide out from a button (learning-services#920, design §1; the
 * prototype's `max-width: 900px`). Wider than a phone's cutoff: beside a
 * 16rem column, the document on a tablet held upright has no room left.
 */
export const CONTENTS_BREAKPOINT = 900

/**
 * Whether the contents slide out. One answer for the outline and the page
 * header that holds its button, so the two never disagree at some width: the
 * header shows the button (its `aria-controls` DocOutline's
 * `DOC_OUTLINE_PANEL_ID`) and sets the outline's `open` model.
 */
export function useContentsDrawer(): ComputedRef<boolean> {
	const { size } = useScreenSize()
	return computed(() => size.width < CONTENTS_BREAKPOINT)
}
