import { computed, ref, shallowRef, watch } from 'vue'
import { answerId, type AnswerEditor } from '@/composables/useAnswerEditor'
import { isMany, type DocBlock } from '@/utils/documentTable'
import { isWritten, recordMatches, recordsOf } from '@/utils/documentView'
import { searchText } from '@/utils/searchText'

/**
 * The records a section has before it offers the search: fewer are found by
 * eye, their cards collapsed to a title and two answers.
 */
export const SEARCH_FROM = 6

type Ids = ReadonlySet<string>
const NONE: Ids = new Set()

/** The same set when there is nothing to add, so a watcher sees no change. */
const withIds = (ids: Ids, more: Ids): Ids =>
	[...more].every((id) => ids.has(id)) ? ids : new Set([...ids, ...more])

/**
 * The search over a long section's records (learning-services#963): which of
 * them show for the text typed. A record shown for it stays until the text
 * changes: an answer saved, or rewritten by the agent, must not take its card
 * from under the student. Nor is a record ever out of sight while an answer
 * of its is open, on its way to the server, or refused and kept.
 */
export function useRecordSearch(block: () => DocBlock, editor: AnswerEditor) {
	const query = ref('')
	const needle = computed(() => searchText(query.value))
	const records = computed(() => (isMany(block()) ? recordsOf(block()) : []))

	const matching = computed<Ids>(() =>
		needle.value
			? new Set(
					records.value
						.filter((r) => recordMatches(block(), r, needle.value))
						.map((r) => r.id)
			  )
			: NONE
	)
	const holding = computed<Ids>(() => {
		if (!needle.value) return NONE
		const held = (id: string) =>
			editor.editing.value === id ||
			editor.isSaving(id) ||
			id in editor.failed.value
		return new Set(
			records.value
				.filter((r) =>
					block().columns.some((c) => held(answerId(block().key, r.id, c.key)))
				)
				.map((r) => r.id)
		)
	})

	// What has shown for the text typed, for as long as it is the same text.
	const past = shallowRef({ needle: '', found: NONE, held: NONE })
	const since = computed(() =>
		past.value.needle === needle.value
			? past.value
			: { needle: needle.value, found: NONE, held: NONE }
	)
	const found = computed(() => withIds(since.value.found, matching.value))
	const held = computed(() => withIds(since.value.held, holding.value))
	watch([needle, found, held], ([needle, found, held]) => {
		past.value = { needle, found, held }
	})

	return {
		query,
		/** What is looked for, as `searchText` gives it; empty for nothing. */
		needle,
		/** The section has enough records written to search. */
		offered: computed(
			() =>
				records.value.filter((r) => isWritten(block(), r)).length >= SEARCH_FROM
		),
		/** How many records were found; null with nothing to look for. */
		count: computed(() =>
			needle.value
				? records.value.filter((r) => found.value.has(r.id)).length
				: null
		),
		/** Whether the record's card shows. */
		shows: (id: string) =>
			!needle.value || found.value.has(id) || held.value.has(id),
		/** Shows the record whatever was typed: one the student returned. */
		keep(id: string) {
			past.value = {
				...since.value,
				held: withIds(since.value.held, new Set([id])),
			}
		},
		clear() {
			query.value = ''
		},
	}
}
