import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Every message a learner can see has a Russian translation in ru.po
// (learning-services#879). The audit found 458 frontend messages without one;
// a learner met «Locked», «PDF document» and the locked-lesson notice in
// English on a Russian page. Nothing failed: `__()` falls back to the English
// source, so a missing entry only shows up when someone looks.
//
// The list is the screens a Cenda learner uses: the course list and page,
// lessons, homework, the profile and the phone's You page, notifications,
// programs, the sidebar and layouts, certificates, search, and the fork's own
// documents, agent and team pages. Quizzes and proctoring (the agent runs
// quizzes), batches, jobs, Raven and the admin settings are left out: Cenda
// does not show them to learners. A file is listed whole, so the staff-only
// parts of a learner page (the course editor buttons on the course page) are
// held to the same rule.
//
// A new learner screen goes on this list. A renamed or moved file fails the
// test until the list follows it.
const LEARNER_FILES: readonly string[] = [
	// Layout, sidebar, search, notifications
	'App.vue',
	'components/Layouts/DesktopLayout.vue',
	'components/Layouts/MobileLayout.vue',
	'components/Layouts/NoSidebarLayout.vue',
	'components/Layouts/MobilePageLayout.vue',
	'components/Layouts/PageHeader.vue',
	'components/Layouts/PageBody.vue',
	'components/Layouts/ListPage.vue',
	'components/Layouts/TabbedDetailPage.vue',
	'components/Layouts/EmptyStateLayout.vue',
	'components/ResponsiveListView.vue',
	'components/Sidebar/AppSidebar.vue',
	'components/Sidebar/SidebarLink.vue',
	'components/Sidebar/SpaceSwitcher.vue',
	'components/Sidebar/UserDropdown.vue',
	'components/CommandPalette/CommandPalette.vue',
	'components/CommandPalette/CommandPaletteGroup.vue',
	'components/CommandPalette/categories.ts',
	'components/Notifications/NotificationPanel.vue',
	'components/AssistantPanel/AssistantPanel.vue',
	'components/InstallPrompt.vue',
	'components/BottomSheet.vue',
	'components/SuggestedAction.vue',
	'components/HeaderButton.vue',
	'components/ProgressBar.vue',
	'components/NoPermission.vue',
	'components/NotPermitted.vue',
	'utils/a11y.ts',
	'pages/NotFound.vue',
	// Home
	'pages/Home/Home.vue',
	'pages/Home/StudentHome.vue',
	'pages/Home/Streak.vue',
	// Course list and course page
	'pages/Courses/Courses.vue',
	'pages/Courses/CourseDetail.vue',
	'pages/Courses/CourseOverview.vue',
	'pages/Courses/CourseSkills.vue',
	'components/Controls/ClearableCombobox.vue',
	'components/CourseCard.vue',
	'components/CourseCardOverlay.vue',
	'components/CourseDocumentCard.vue',
	'components/CourseInstructors.vue',
	'components/CourseOutline.vue',
	'components/ChapterRow.vue',
	'components/CourseReviews.vue',
	'components/RelatedCourses.vue',
	'components/UserAvatar.vue',
	'components/VideoPreview.vue',
	'components/CourseProgram/CompetencyLevel.vue',
	'components/CourseProgram/CourseChapters.vue',
	'components/CourseProgram/CourseCompetencies.vue',
	'components/CourseProgram/LessonObjectives.vue',
	// Lessons
	'pages/Lesson.vue',
	'components/LessonContent.vue',
	'components/LessonEntry.vue',
	'components/LockedLessonNotice.vue',
	'components/StudentLessonSidebar.vue',
	'components/PdfBlock.vue',
	'components/VideoBlock.vue',
	'components/AudioBlock.vue',
	'components/Discussions.vue',
	'components/DiscussionReplies.vue',
	'components/Modals/DiscussionModal.vue',
	'components/Notes/Notes.vue',
	'components/Notes/InlineLessonMenu.vue',
	'components/CertificationLinks.vue',
	// Homework
	'pages/Homework/Homework.vue',
	'components/Homework/HomeworkDiff.vue',
	'components/Homework/HomeworkFiles.vue',
	'components/Homework/HomeworkHistory.vue',
	'components/Homework/HomeworkMine.vue',
	'components/Homework/HomeworkQueue.vue',
	'components/Homework/HomeworkReturnDialog.vue',
	'components/Homework/HomeworkReview.vue',
	'components/Homework/HomeworkVersions.vue',
	'components/Homework/LessonHomework.vue',
	// Profile, settings, the phone's You page
	'pages/Profile.vue',
	'pages/ProfileAbout.vue',
	'components/Profile/ProfileFact.vue',
	'components/Profile/ProfileNameEdit.vue',
	'components/Profile/ProfileSettings.vue',
	'components/Controls/Uploader.vue',
	'pages/MobileYou.vue',
	'components/Settings/Mobile/SettingsRow.vue',
	'components/Settings/Mobile/SettingsRowGroup.vue',
	'components/Settings/Mobile/SettingsRowList.vue',
	'components/Settings/youRows.ts',
	'components/Settings/mobileSettings.ts',
	// Programs
	'pages/Programs/Programs.vue',
	'pages/Programs/StudentPrograms.vue',
	'pages/Programs/ProgramDetail.vue',
	'pages/Programs/ProgramEnrollment.vue',
	// Certificates
	'pages/Courses/CourseCertification.vue',
	'components/UpcomingEvaluations.vue',
	'components/Modals/EvaluationModal.vue',
	'pages/CertifiedParticipants.vue',
	// Documents, agent, team
	'pages/Documents/Documents.vue',
	'pages/Documents/Document.vue',
	'components/Documents/BlockFields.vue',
	'components/Documents/DocTableEditor.vue',
	'components/Documents/DocumentOutline.vue',
	'components/Documents/DocumentRow.vue',
	'components/Documents/LessonBlocks.vue',
	'components/Documents/LessonDocument.vue',
	'components/Documents/RowCard.vue',
	'components/Documents/StateBadge.vue',
	'components/Documents/TableCell.vue',
	'utils/documentView.ts',
	'pages/Agent/Agent.vue',
	'pages/Team/Team.vue',
	'pages/Team/NewTeam.vue',
	'pages/Team/Join.vue',
	'components/Team/TeamAssignments.vue',
	'components/Team/TeamDocuments.vue',
	'components/Team/TeamEntryBody.vue',
	'components/Team/TeamHomeworkDue.vue',
	'components/Team/TeamMembers.vue',
	'components/Team/TeamReport.vue',
]

// The counts' noun forms (`plural()`): each form is its own message, handed to
// `__()` as a variable, so the call scan below cannot see them.
const PLURAL_FILES: readonly string[] = [
	'utils/plural.ts',
	'utils/homework.ts',
	'utils/team.ts',
	'utils/documentTable.ts',
	'utils/documentView.ts',
]

const SRC = resolve(process.cwd(), 'src')
const RU_PO = resolve(process.cwd(), '../lms/locale/ru.po')

const read = (file: string): string => readFileSync(resolve(SRC, file), 'utf8')

// The body of a JS string literal, as the runtime sees it.
const unescape = (body: string): string =>
	body.replace(/\\(.)/g, (_, ch: string) =>
		ch === 'n' ? '\n' : ch === 't' ? '\t' : ch
	)

// `__('…')`, `__("…")` and a template literal without `${}` — the forms
// Frappe's extractor puts in the catalogue. A call with a variable is skipped.
const CALL =
	/\b__\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\$]|\\.)*)`)/g

const messagesIn = (source: string): string[] =>
	[...source.matchAll(CALL)]
		.map((m) => unescape(m[1] ?? m[2] ?? m[3]))
		// `__(' ')` (a blank filter option) translates to itself.
		.filter((message) => message.trim() !== '')

const PLURAL_FORM = /\b(?:one|few|many|other):\s*'((?:[^'\\]|\\.)*)'/g

const pluralFormsIn = (source: string): string[] =>
	[...source.matchAll(PLURAL_FORM)].map((m) => unescape(m[1]))

// msgid → msgstr. The file is single-line entries, but a wrapped one
// (`msgid ""` then continuation lines) is read too. An entry with a context or
// marked fuzzy never reaches `__()`, so it does not count.
const parsePo = (text: string): Map<string, string> => {
	const entries = new Map<string, string>()
	for (const block of text.split(/\n\s*\n/)) {
		if (/^#,.*\bfuzzy\b/m.test(block) || /^msgctxt /m.test(block)) continue
		const field = (name: string): string | undefined => {
			const m = block.match(
				new RegExp(
					`^${name} ("(?:[^"\\\\]|\\\\.)*")((?:\\n"(?:[^"\\\\]|\\\\.)*")*)`,
					'm'
				)
			)
			if (!m) return undefined
			return (m[1] + m[2])
				.split('\n')
				.map((part) => JSON.parse(part) as string)
				.join('')
		}
		const id = field('msgid')
		const str = field('msgstr')
		if (id && str !== undefined) entries.set(id, str)
	}
	return entries
}

const placeholders = (message: string): string =>
	(message.match(/{\d+}/g) || []).sort().join(',')

describe('learner-visible messages have a Russian translation', () => {
	const ru = parsePo(readFileSync(RU_PO, 'utf8'))

	it('reads the catalogue', () => {
		// A broken parser would read nothing, and every check below would then
		// fail for the wrong reason, or a lenient one pass for it.
		expect(ru.get('Courses')).toBe('Курсы')
		expect(ru.size).toBeGreaterThan(2000)
	})

	it('reads a wrapped entry and skips fuzzy and context ones', () => {
		const po = parsePo(
			[
				'msgid ""\n"A long "\n"message"\nmsgstr ""\n"Длинное "\n"сообщение"',
				'#, fuzzy\nmsgid "Guess"\nmsgstr "Догадка"',
				'msgctxt "menu"\nmsgid "Open"\nmsgstr "Открыть"',
			].join('\n\n')
		)
		expect(po.get('A long message')).toBe('Длинное сообщение')
		expect(po.has('Guess')).toBe(false)
		expect(po.has('Open')).toBe(false)
	})

	it('lists files that exist', () => {
		const missing = [...LEARNER_FILES, ...PLURAL_FILES].filter(
			(file) => !existsSync(resolve(SRC, file))
		)
		expect(missing).toEqual([])
	})

	const messages = (): [string, string][] => [
		...LEARNER_FILES.flatMap((file) =>
			messagesIn(read(file)).map((m): [string, string] => [file, m])
		),
		...PLURAL_FILES.flatMap((file) =>
			pluralFormsIn(read(file)).map((m): [string, string] => [file, m])
		),
	]

	it('finds the messages', () => {
		// The scan itself: a regex that stopped matching would pass vacuously.
		const found = messages().map(([, m]) => m)
		expect(found).toContain('Locked')
		expect(found).toContain('{0} user ratings [few]')
		expect(found.length).toBeGreaterThan(500)
	})

	it('translates every one of them in ru.po', () => {
		const untranslated = messages()
			.filter(([, message]) => !ru.get(message))
			.map(([file, message]) => `${file}: ${message}`)
		expect([...new Set(untranslated)]).toEqual([])
	})

	it('keeps the placeholders of each', () => {
		const broken = messages()
			.filter(([, message]) => ru.get(message))
			.filter(
				([, message]) =>
					placeholders(message) !== placeholders(ru.get(message)!)
			)
			.map(([file, message]) => `${file}: ${message} → ${ru.get(message)}`)
		expect([...new Set(broken)]).toEqual([])
	})
})
