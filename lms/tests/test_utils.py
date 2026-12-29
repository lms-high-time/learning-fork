# Copyright (c) 2021, FOSS United and Contributors
# See license.txt

import html
import json
import re
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

import frappe
from frappe.custom.doctype.custom_field.custom_field import create_custom_field
from frappe.tests import UnitTestCase
from frappe.utils import escape_html, get_system_timezone, getdate, to_timedelta

import lms
from lms.lms.doctype.lms_certificate.lms_certificate import is_certified
from lms.lms.test_helpers import BaseTestUtils
from lms.lms.utils import (
	DEFAULT_PAGE_LENGTH,
	MAX_EDITORJS_DEPTH,
	MAX_PAGE_LENGTH,
	SANITISER_ARTEFACTS,
	category_translation_fields,
	convert_from_system_timezone,
	course_translation_fields,
	create_user,
	enroll_in_program,
	format_timezone,
	get_average_rating,
	get_batch_count,
	get_batch_details,
	get_batches,
	get_category_label,
	get_chapters,
	get_course_categories,
	get_course_count,
	get_course_details,
	get_courses,
	get_evaluation_display_timezone,
	get_evaluator,
	get_featured_courses,
	get_instructors,
	get_lesson_index,
	get_lesson_url,
	get_lessons,
	get_lms_route,
	get_membership,
	get_program_details,
	get_programs,
	get_reviews,
	has_course_instructor_role,
	has_evaluator_role,
	has_moderator_role,
	has_student_role,
	is_instructor,
	localize_course,
	localize_program,
	program_translation_fields,
	resolve_page_length,
	sanitize_editorjs,
	slugify,
)


class TestLMSUtils(BaseTestUtils):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		cls._setup_course_flow()
		cls._setup_batch_flow()

	def test_simple_slugs(self):
		self.assertEqual(slugify("hello-world"), "hello-world")
		self.assertEqual(slugify("Hello World"), "hello-world")
		self.assertEqual(slugify("Hello, World!"), "hello-world")

	def test_duplicates_slugs(self):
		self.assertEqual(slugify("Hello World", ["hello-world"]), "hello-world-2")
		self.assertEqual(slugify("Hello World", ["hello-world", "hello-world-2"]), "hello-world-3")

	def test_get_membership(self):
		membership = get_membership(self.course.name, self.student1.email)
		self.assertIsNotNone(membership)
		self.assertEqual(membership.course, self.course.name)
		self.assertEqual(membership.member, self.student1.email)

	def test_get_chapters(self):
		chapters = get_chapters(self.course.name)
		self.assertEqual(len(chapters), len(self.course.chapters))

		for i, chapter in enumerate(chapters, start=1):
			self.assertEqual(chapter.title, f"Chapter {i}")

	def test_get_lessons(self):
		lessons = get_lessons(self.course.name)
		all_lessons = frappe.db.count("Course Lesson", {"course": self.course.name})
		self.assertEqual(len(lessons), all_lessons)

	def test_get_instructors(self):
		instructors = get_instructors("LMS Course", self.course.name)
		self.assertEqual(len(instructors), len(self.course.instructors))
		self.assertEqual(instructors[0].name, "frappe@example.com")

	def test_get_average_rating(self):
		average_rating = get_average_rating(self.course.name)
		self.assertEqual(average_rating, 4.5)

	def test_get_reviews_returns_raw_creation_scaled_rating_and_owner_newest_first(self):
		reviews = get_reviews(self.course.name)

		with self.subTest(case="count"):
			self.assertEqual(len(reviews), 2)

		with self.subTest(case="creation_is_datetime"):
			# Regression guard: get_reviews must return the raw `creation` datetime,
			# not a pretty_date() string. The frontend computes the relative age from
			# this value, so a prettified string made every review render as "Today".
			for review in reviews:
				self.assertIsInstance(review.creation, datetime)

		# `owner` is a login email, so no caller gets it; reviews are told apart by username.
		def by(student):
			return next(r for r in reviews if r.owner_details.username == student.username)

		with self.subTest(case="scales_rating_to_display_range"):
			# stored 0-1 fractions are returned on the 0-5 display scale (x out_of_ratings)
			self.assertEqual(by(self.student1).rating, 4.0)  # stored 0.8
			self.assertEqual(by(self.student2).rating, 5.0)  # stored 1.0

		with self.subTest(case="includes_owner_details"):
			self.assertEqual(by(self.student1).owner_details.full_name, self.student1.full_name)
			self.assertNotIn("owner", by(self.student1))

		with self.subTest(case="ordered_newest_first"):
			# student2's review is added after student1's; order_by creation desc
			self.assertEqual(
				[r.owner_details.username for r in reviews],
				[self.student2.username, self.student1.username],
			)

	def test_get_average_rating_none_without_reviews(self):
		course = frappe.new_doc("LMS Course")
		course.update(
			{
				"title": "Unrated Course",
				"short_introduction": "No reviews yet",
				"description": "A course with no reviews.",
				"category": self.course.category,
				"published": 1,
				"instructors": [{"instructor": "frappe@example.com"}],
			}
		)
		course.save()
		self.assertIsNone(get_average_rating(course.name))

	def test_get_lesson_index(self):
		lessons = get_lessons(self.course.name)
		for lesson in lessons:
			self.assertEqual(get_lesson_index(lesson.name), lesson.number)

	def test_get_lesson_url(self):
		lessons = get_lessons(self.course.name)
		for lesson in lessons:
			expected_url = get_lms_route(f"courses/{self.course.name}/learn/{lesson.number}")
			self.assertEqual(get_lesson_url(self.course.name, lesson.number), expected_url)

	def test_is_instructor(self):
		frappe.session.user = "frappe@example.com"
		self.assertTrue(is_instructor(self.course.name))
		frappe.session.user = "Administrator"
		self.assertFalse(is_instructor(self.course.name))

	def test_has_role_checks_by_role(self):
		cases = [
			(
				"course_instructor",
				has_course_instructor_role,
				["frappe@example.com"],
				["student1@example.com"],
			),
			("moderator", has_moderator_role, ["frappe@example.com"], ["student2@example.com"]),
			("evaluator", has_evaluator_role, ["frappe@example.com"], ["student2@example.com"]),
			("student", has_student_role, ["student1@example.com", "student2@example.com"], []),
		]
		for case, checker, holders, non_holders in cases:
			with self.subTest(case=case):
				for holder in holders:
					self.assertIsNotNone(checker(holder))
				for non_holder in non_holders:
					self.assertIsNone(checker(non_holder))

	def test_is_certified(self):
		frappe.session.user = self.student1.email
		self.assertIsNotNone(is_certified(self.course.name))
		frappe.session.user = self.student2.email
		self.assertIsNone(is_certified(self.course.name))
		frappe.session.user = "Administrator"

	def test_rating_validation(self):
		student3 = self._create_user("student3@example.com", "Emily", "Cooper", ["LMS Student"])
		with self.assertRaises(frappe.exceptions.ValidationError):
			frappe.session.user = student3.email
			review = frappe.new_doc("LMS Course Review")
			review.course = self.course.name
			review.rating = -0.5
			review.review = "Bad course"
			review.save()
		frappe.session.user = "Administrator"

	def test_get_evaluator(self):
		evaluator_email = get_evaluator(self.course.name, self.batch.name)
		self.assertEqual(evaluator_email, self.evaluator.evaluator)

	def test_get_course_details(self):
		# Shrunk to the returned key set plus counts: get_course_fields() plus what
		# get_course_details adds on top of it, rather than re-asserting every field
		# value the function only ever forwards verbatim from the doc.
		course_details = get_course_details(self.course.name)
		expected_keys = {
			"name",
			"title",
			"category",
			"description",
			"short_introduction",
			"tags",
			"published",
			"instructors",
		}
		self.assertTrue(expected_keys.issubset(course_details.keys()))
		self.assertEqual(course_details.name, self.course.name)
		self.assertEqual(len(course_details.instructors), len(self.course.instructors))

	def test_get_batch_details(self):
		# Shrunk to the returned key set plus counts, for the same reason as
		# test_get_course_details above.
		batch_details = get_batch_details(self.batch.name)
		expected_keys = {
			"name",
			"title",
			"description",
			"batch_details",
			"start_date",
			"end_date",
			"start_time",
			"end_time",
			"timezone",
			"published",
			"evaluation_end_date",
			"instructors",
			"courses",
			"student_count",
			"is_student",
		}
		self.assertTrue(expected_keys.issubset(batch_details.keys()))
		self.assertEqual(batch_details.name, self.batch.name)
		self.assertEqual(len(batch_details.courses), len(self.batch.courses))
		self.assertEqual(len(batch_details.instructors), len(self.batch.instructors))
		self.assertEqual(batch_details.student_count, 2)
		self.assertNotIn("students", batch_details)

	def test_course_categories_list_used_published_ones_with_a_clear_option(self):
		with self.subTest(case="includes_used_category"):
			labels = [category["label"] for category in get_course_categories()]
			self.assertIn(self.course.category, labels)

		with self.subTest(case="has_clear_option"):
			categories = get_course_categories()
			self.assertEqual(categories[0], {"label": "", "value": None})

		with self.subTest(case="independent_of_active_filter"):
			other = self._create_user("creator2@example.com", "Cat", "Two", ["Course Creator"])
			if not frappe.db.exists("LMS Category", "Marketing"):
				frappe.get_doc({"doctype": "LMS Category", "category": "Marketing"}).insert(
					ignore_permissions=True
				)

			second = frappe.new_doc("LMS Course")
			second.update(
				{
					"title": "Second Utility Course",
					"short_introduction": "Another course",
					"description": "Second course description.",
					"category": "Marketing",
					"published": 1,
					"instructors": [{"instructor": other.email}],
				}
			)
			second.save()

			labels = [category["label"] for category in get_course_categories()]
			self.assertIn("Business", labels)
			self.assertIn("Marketing", labels)

		with self.subTest(case="excludes_unpublished"):
			if not frappe.db.exists("LMS Category", "Hidden"):
				frappe.get_doc({"doctype": "LMS Category", "category": "Hidden"}).insert(
					ignore_permissions=True
				)

			draft = frappe.new_doc("LMS Course")
			draft.update(
				{
					"title": "Draft Utility Course",
					"short_introduction": "Draft",
					"description": "Draft description.",
					"category": "Hidden",
					"published": 0,
					"instructors": [{"instructor": "frappe@example.com"}],
				}
			)
			draft.save()

			labels = [category["label"] for category in get_course_categories()]
			self.assertNotIn("Hidden", labels)

	def test_create_user(self):
		user = create_user(
			email="testuser@example.com", first_name="Test", last_name="User", roles=["LMS Student"]
		)
		self.assertEqual(user.email, "testuser@example.com")
		self.assertEqual(user.first_name, "Test")
		self.assertEqual(user.last_name, "User")
		self.assertEqual(user.full_name, "Test User")
		self.assertIn("LMS Student", [role.role for role in user.roles])

	def test_create_user_with_full_name(self):
		user = create_user(
			email="fullnameuser@example.com", full_name="John Michael Doe", roles=["Course Creator"]
		)
		self.assertEqual(user.first_name, "John")
		self.assertEqual(user.last_name, "Michael Doe")
		self.assertEqual(user.full_name, "John Michael Doe")
		self.assertIn("Course Creator", [role.role for role in user.roles])


# Fixture-free (no DB) coverage for the lesson-content EditorJS-JSON guard.
# The content field can hold non-JSON (e.g. a lesson edited from the Desk form,
# whose raw textarea has no EditorJS editor). Every reader must fail soft.
import unittest  # noqa: E402

from lms.lms.utils import get_editorjs_blocks, get_lesson_icon  # noqa: E402


def _content(*blocks):
	return frappe.as_json({"blocks": list(blocks)})


class TestGetEditorjsBlocks(unittest.TestCase):
	def test_non_json_content_returns_empty(self):
		# Exact repro from the reported bug: a raw video URL in the content field.
		for raw in ("https://www.youtube.com/watch?v=htpg8CuD1Ec", "", "plain", "<p>x</p>"):
			with self.subTest(raw=raw):
				self.assertEqual(get_editorjs_blocks(raw), [])

	def test_non_string_or_non_object_returns_empty(self):
		for raw in (None, 123, "[]", '["a"]', "null", "{}", '{"blocks": null}'):
			with self.subTest(raw=raw):
				self.assertEqual(get_editorjs_blocks(raw), [])

	def test_valid_editorjs_returns_blocks(self):
		blocks = get_editorjs_blocks(_content({"type": "header", "data": {"text": "Hi"}}))
		self.assertEqual(len(blocks), 1)
		self.assertEqual(blocks[0]["type"], "header")

	def test_non_dict_blocks_are_filtered_out(self):
		# Valid JSON envelope, but the blocks list holds junk. Readers call block.get(...),
		# so anything that isn't a dict must be dropped rather than reaching them.
		content = frappe.as_json(
			{"blocks": ["a string", None, 42, ["nested"], {"type": "header", "data": {}}]}
		)
		blocks = get_editorjs_blocks(content)
		self.assertEqual([b["type"] for b in blocks], ["header"])

	def test_blocks_with_non_dict_data_are_filtered_out(self):
		# The block is a dict but its `data` is present and not a dict; readers do
		# block.get("data", {}).get(...) / block["data"][...], so these must be dropped.
		# null counts as present-but-non-dict (a `.get("data", {})` guard wouldn't catch it).
		# Only a block with a dict data or no data key at all survives.
		content = frappe.as_json(
			{
				"blocks": [
					{"type": "quiz", "data": "x"},
					{"type": "quiz", "data": ["a"]},
					{"type": "quiz", "data": 5},
					{"type": "quiz", "data": None},
					{"type": "header"},
					{"type": "paragraph", "data": {"text": "ok"}},
				]
			}
		)
		blocks = get_editorjs_blocks(content)
		self.assertEqual([b["type"] for b in blocks], ["header", "paragraph"])


class TestGetLessonIcon(unittest.TestCase):
	"""get_lesson_icon builds the course-outline icons; before the guard a single
	lesson with non-JSON content 500'd the whole lesson list for every viewer.
	"""

	def test_non_json_content_falls_back_without_raising(self):
		# Must NOT raise; with no recognisable blocks it falls through to the list icon.
		self.assertEqual(get_lesson_icon("", "https://youtu.be/x"), "icon-list")

	def test_video_embed_icon(self):
		for service in ("youtube", "vimeo", "cloudflareStream", "bunnyStream"):
			with self.subTest(service=service):
				content = _content({"type": "embed", "data": {"service": service}})
				self.assertEqual(get_lesson_icon("", content), "icon-youtube")

	def test_video_upload_icon(self):
		content = _content({"type": "upload", "data": {"file_type": "mp4"}})
		self.assertEqual(get_lesson_icon("", content), "icon-youtube")

	def test_quiz_assignment_program_icons(self):
		cases = {
			"quiz": "icon-quiz",
			"assignment": "icon-assignment",
			"program": "icon-code",
		}
		for block_type, icon in cases.items():
			with self.subTest(block_type=block_type):
				content = _content({"type": block_type, "data": {}})
				self.assertEqual(get_lesson_icon("", content), icon)

	def test_malformed_blocks_do_not_raise(self):
		# Valid JSON whose upload/embed blocks are missing `data` or the field the reader
		# reaches for. Each must fall through to the list icon, never AttributeError.
		for block in (
			{"type": "upload"},
			{"type": "upload", "data": {}},
			{"type": "upload", "data": {"file_type": None}},
			{"type": "embed"},
			{"type": "embed", "data": {}},
		):
			with self.subTest(block=block):
				self.assertEqual(get_lesson_icon("", _content(block)), "icon-list")


class TestResolvePageLength(UnitTestCase):
	"""
	`createListResource` sends `limit_page_length` and then advances `start` by
	the same number. An endpoint that ignores it returns a page of a different
	size, so the next page either repeats rows or skips them. These endpoints
	are open to guests, so the value is also bounded.
	"""

	def test_client_page_size_is_honoured(self):
		self.assertEqual(resolve_page_length(60), 60)

	def test_missing_page_size_falls_back_to_the_default(self):
		for empty in (None, "", 0):
			with self.subTest(value=empty):
				self.assertEqual(resolve_page_length(empty), DEFAULT_PAGE_LENGTH)

	def test_numeric_strings_are_accepted(self):
		self.assertEqual(resolve_page_length("60"), 60)

	def test_unparseable_values_fall_back_rather_than_raise(self):
		for junk in ("abc", "12; DROP TABLE", [], {}):
			with self.subTest(value=junk):
				self.assertEqual(resolve_page_length(junk), DEFAULT_PAGE_LENGTH)

	def test_boundaries(self):
		self.assertEqual(resolve_page_length(1), 1)
		self.assertEqual(resolve_page_length(MAX_PAGE_LENGTH), MAX_PAGE_LENGTH)
		self.assertEqual(resolve_page_length(MAX_PAGE_LENGTH + 1), MAX_PAGE_LENGTH)

	def test_negative_page_size_never_reaches_the_query(self):
		self.assertEqual(resolve_page_length(-5), 1)


class TestListEndpointPaging(BaseTestUtils):
	"""
	`createListResource` asks for a page size and then advances `start` by that
	same number, so an endpoint that answers with a different number of rows
	makes the next page overlap the last one.

	The courses list is the awkward one: featured courses lead it and come from
	a second query, so they have to be counted against the same page budget.
	These build their own category so the assertions are about a known four
	courses rather than whatever the site happens to hold.
	"""

	CATEGORY = "Paging Test Category"
	STARTED_TODAY = "Paging Batch Already Started"
	featured_titles = ["Paging Featured A", "Paging Featured B"]
	plain_titles = ["Paging Plain A", "Paging Plain B"]

	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		if not frappe.db.exists("LMS Category", cls.CATEGORY):
			frappe.get_doc({"doctype": "LMS Category", "category": cls.CATEGORY}).insert(
				ignore_permissions=True
			)

		for title in cls.featured_titles + cls.plain_titles:
			cls._create_paging_course(title, featured=title in cls.featured_titles)

	@classmethod
	def _create_paging_course(cls, title, featured):
		if frappe.db.exists("LMS Course", {"title": title}):
			return
		course = frappe.new_doc("LMS Course")
		course.update(
			{
				"title": title,
				"short_introduction": "Paging fixture",
				"description": "Paging fixture",
				"category": cls.CATEGORY,
				"published": 1,
				"featured": 1 if featured else 0,
				"instructors": [{"instructor": "Administrator"}],
			}
		)
		course.insert(ignore_permissions=True)

	def _filters(self):
		# `live` is the Published tab: it excludes featured from the main query
		# and leads the list with them instead.
		return {"published": 1, "live": 1, "category": self.CATEGORY}

	def _page(self, start, size):
		return get_courses(filters=self._filters(), start=start, limit_page_length=size)

	def test_an_announcement_follows_the_open_courses_on_the_live_tab(self):
		"""learning-services#391: an announced course is published and upcoming;
		on a tab of its own nobody found it, so the live tab shows it last."""
		course = frappe.new_doc("LMS Course")
		course.update(
			{
				"title": "Paging Announced",
				"short_introduction": "Paging fixture",
				"description": "Paging fixture",
				"category": self.CATEGORY,
				"published": 1,
				"upcoming": 1,
				"instructors": [{"instructor": "Administrator"}],
			}
		)
		course.insert(ignore_permissions=True)

		titles = [row.title for row in self._page(0, 10)]
		self.assertEqual(titles[-1], "Paging Announced")
		self.assertEqual(get_course_count(filters=self._filters()), len(titles))

	def test_featured_courses_come_out_of_the_page_budget(self):
		# The regression: two featured courses were prepended to an already-full
		# page, so asking for three returned four.
		self.assertEqual(len(self._page(0, 3)), 3)

	def test_the_featured_courses_still_lead_the_list(self):
		titles = [course.title for course in self._page(0, 4)]
		self.assertEqual(set(titles[:2]), set(self.featured_titles))

	def test_the_second_page_carries_on_where_the_first_stopped(self):
		first = [course.name for course in self._page(0, 3)]
		second = [course.name for course in self._page(3, 3)]
		self.assertEqual(len(second), 1)
		self.assertEqual(set(first) & set(second), set())

	def test_every_course_appears_exactly_once_across_the_pages(self):
		seen = [course.title for course in self._page(0, 3)] + [course.title for course in self._page(3, 3)]
		self.assertEqual(sorted(seen), sorted(self.featured_titles + self.plain_titles))

	def test_the_featured_read_stops_at_the_window(self):
		"""The featured rows lead the list, but only the ones the page shows are
		read: this is open to guests too, and there is no ceiling on how many
		courses a site marks featured."""
		with patch("lms.lms.utils.get_featured_courses", wraps=get_featured_courses) as read:
			self._page(3, 3)
		self.assertEqual(read.call_args.args[3], 6)

	def test_the_count_includes_the_featured_courses(self):
		self.assertEqual(get_course_count(filters=self._filters()), 4)

	def test_the_batch_count_agrees_with_the_batch_list(self):
		filters = {"published": 1}
		listed = get_batches(filters=filters.copy(), start=0, limit_page_length=MAX_PAGE_LENGTH)
		self.assertEqual(get_batch_count(filters=filters.copy()), len(listed))

	def test_the_batch_count_drops_the_batches_the_list_drops(self):
		"""
		Upcoming is settled in Python, not in the query: a batch that started
		earlier today still matches `start_date >= today` but is already under
		way, so the list removes it. A count taken straight from the query would
		keep it, and the footer would promise a row that is not there.
		"""
		self._create_started_today_batch()
		filters = {"published": 1, "start_date": [">=", getdate()]}

		listed = get_batches(filters=filters.copy(), start=0, limit_page_length=MAX_PAGE_LENGTH)
		titles = [batch.title for batch in listed]

		self.assertNotIn(self.STARTED_TODAY, titles)
		self.assertEqual(get_batch_count(filters=filters.copy()), len(listed))

	def test_the_archived_batch_count_agrees_with_the_archived_list(self):
		"""The other side of the same boundary: a batch that started earlier today
		is archived, and the query's `start_date <= today` cannot say so."""
		self._create_started_today_batch()
		filters = {"published": 1, "start_date": ["<=", getdate()]}

		listed = get_batches(filters=filters.copy(), start=0, limit_page_length=MAX_PAGE_LENGTH)

		self.assertIn(self.STARTED_TODAY, [batch.title for batch in listed])
		self.assertEqual(get_batch_count(filters=filters.copy()), len(listed))

	def test_the_batch_count_never_walks_the_rows(self):
		"""The count is open to guests, so it must stay a COUNT.

		It used to fetch every matching batch and run the list's Python pass over
		the lot, which made an anonymous request cost as much as the site has
		batches. Nothing may call that pass on the counting path again.
		"""
		self._create_started_today_batch()
		filters = {"published": 1, "start_date": [">=", getdate()]}
		expected = get_batch_count(filters=filters.copy())

		with patch("lms.lms.utils.filter_batches_based_on_start_time") as walked:
			walked.side_effect = AssertionError("the count fetched and filtered the rows")
			self.assertEqual(get_batch_count(filters=filters.copy()), expected)

	def _create_started_today_batch(self):
		if frappe.db.exists("LMS Batch", {"title": self.STARTED_TODAY}):
			return
		batch = frappe.new_doc("LMS Batch")
		batch.update(
			{
				"title": self.STARTED_TODAY,
				"start_date": getdate(),
				"end_date": getdate(),
				# Before any wall clock this test can run at, so the list always
				# treats it as already under way.
				"start_time": "00:00:00",
				"end_time": "00:00:01",
				"timezone": "Asia/Kolkata",
				"published": 1,
				"description": "Paging fixture",
				"batch_details": "Paging fixture",
				"instructors": [{"instructor": "Administrator"}],
			}
		)
		batch.insert(ignore_permissions=True)

	def test_a_guest_with_no_access_is_counted_as_nothing(self):
		frappe.db.set_single_value("LMS Settings", "allow_guest_access", 0)
		frappe.set_user("Guest")
		try:
			self.assertEqual(get_course_count(filters=self._filters()), 0)
			self.assertEqual(get_batch_count(filters={"published": 1}), 0)
		finally:
			frappe.set_user("Administrator")
			frappe.db.set_single_value("LMS Settings", "allow_guest_access", 1)


class TestFormatTimezone(UnitTestCase):
	def test_iana_zone_gains_its_offset(self):
		self.assertEqual(format_timezone("Asia/Kolkata", "2026-08-03"), "Asia/Kolkata (GMT+5:30)")

	def test_offset_is_read_at_the_given_instant(self):
		# America/Santiago is GMT-4 through winter and flips to GMT-3 in September.
		self.assertEqual(format_timezone("America/Santiago", "2026-08-03"), "America/Santiago (GMT-4:00)")
		self.assertEqual(format_timezone("America/Santiago", "2026-10-03"), "America/Santiago (GMT-3:00)")

	def test_legacy_free_text_is_echoed(self):
		self.assertEqual(format_timezone("IST (GMT+5:30)", "2026-08-03"), "IST (GMT+5:30)")

	def test_hostile_value_is_echoed(self):
		# ZoneInfo resolves keys against the filesystem, so a traversal attempt has
		# to be rejected as free text rather than raising out of an email.
		self.assertEqual(format_timezone("../../../etc/passwd", "2026-08-03"), "../../../etc/passwd")

	def test_empty_stays_empty(self):
		self.assertEqual(format_timezone(None), "")
		self.assertEqual(format_timezone(""), "")


@patch("lms.lms.utils.get_system_timezone", return_value="Asia/Kolkata")
class TestConvertFromSystemTimezone(UnitTestCase):
	def test_converts_the_wall_clock(self, _system_timezone):
		date, time = convert_from_system_timezone("2026-08-03", "10:00:00", "Europe/Berlin")
		self.assertEqual(date, getdate("2026-08-03"))
		self.assertEqual(time.strftime("%H:%M"), "06:30")

	def test_rolls_back_into_the_previous_day(self, _system_timezone):
		date, time = convert_from_system_timezone("2026-08-03", "09:00:00", "America/Los_Angeles")
		self.assertEqual(date, getdate("2026-08-02"))
		self.assertEqual(time.strftime("%H:%M"), "20:30")

	def test_accepts_a_timedelta(self, _system_timezone):
		# Time fields come back from the DB as timedelta, not str.
		date, time = convert_from_system_timezone(
			getdate("2026-08-03"), to_timedelta("09:00:00"), "America/New_York"
		)
		self.assertEqual(date, getdate("2026-08-02"))
		self.assertEqual(time.strftime("%H:%M"), "23:30")

	def test_same_zone_is_untouched(self, _system_timezone):
		date, time = convert_from_system_timezone("2026-08-03", "10:00:00", "Asia/Kolkata")
		self.assertEqual(date, getdate("2026-08-03"))
		self.assertEqual(time.strftime("%H:%M"), "10:00")

	def test_legacy_free_text_is_not_converted(self, _system_timezone):
		# There is no offset to convert against, so the clock is labelled, not moved.
		date, time = convert_from_system_timezone("2026-08-03", "10:00:00", "IST (GMT+5:30)")
		self.assertEqual(date, getdate("2026-08-03"))
		self.assertEqual(time.strftime("%H:%M"), "10:00")


class TestEvaluationDisplayTimezone(BaseTestUtils):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		cls.admin = cls._create_user(
			"frappe@example.com", "Frappe", "Admin", ["Moderator", "Course Creator", "Batch Evaluator"]
		)
		cls.evaluator = cls._create_evaluator()
		cls.course = cls._create_course(title="Display Timezone Course")

	def test_batch_timezone_wins(self):
		batch = self._create_batch(self.course.name, title="Display Timezone Batch")
		frappe.db.set_value("LMS Batch", batch.name, "timezone", "Europe/Berlin")
		self.assertEqual(get_evaluation_display_timezone(self.course.name, batch.name), "Europe/Berlin")

	def test_paid_certificate_course_timezone_when_there_is_no_batch(self):
		frappe.db.set_value(
			"LMS Course",
			self.course.name,
			{"paid_certificate": 1, "timezone": "Europe/Berlin"},
		)
		self.assertEqual(get_evaluation_display_timezone(self.course.name), "Europe/Berlin")

	def test_course_timezone_ignored_without_a_paid_certificate(self):
		# The field `depends_on` paid_certificate, so an unset course can be holding
		# a stale value from a toggle.
		frappe.db.set_value(
			"LMS Course",
			self.course.name,
			{"paid_certificate": 0, "timezone": "Europe/Berlin"},
		)
		self.assertEqual(get_evaluation_display_timezone(self.course.name), get_system_timezone())

	def test_falls_back_to_the_system_timezone(self):
		self.assertEqual(get_evaluation_display_timezone(self.course.name), get_system_timezone())


class TestEditorJsSanitisation(unittest.TestCase):
	"""
	Every lesson save runs its EditorJS payload through `sanitize_editorjs`.
	The inline tools each wrap the selection in their own tag, and a tag the
	sanitiser does not recognise is unwrapped -- the text survives, the styling
	does not, and the author only finds out when the lesson renders plain.
	"""

	def _text(self, raw):
		return json.loads(sanitize_editorjs(raw))["blocks"][0]["data"]["text"]

	def _payload(self, text):
		return json.dumps({"blocks": [{"type": "paragraph", "data": {"text": text}}]})

	def test_keeps_a_span_carrying_class_and_style(self):
		# The align tool carries its whole payload in an attribute, so it is the
		# one a tag-level allowlist can silently strip.
		text = '<span class="lms-align" style="text-align: center; ' 'display: block;">mid</span>'
		out = self._text(self._payload(text))
		self.assertIn("lms-align", out)
		self.assertIn("text-align:center", out.replace(" ;", ";"))
		self.assertIn("display:block", out)

	def test_keeps_the_other_inline_tools(self):
		out = self._text(self._payload("<b>b</b><u>u</u><s>s</s>"))
		for tag in ("<b>", "<u>", "<s>"):
			self.assertIn(tag, out)

	def test_a_custom_element_is_unwrapped(self):
		# Why the contract above is pinned. frappe's sanitiser allowlists tags by
		# name and knows no custom elements, so one is unwrapped and its styling
		# lost while the text stays -- which reads as "colour does nothing" rather
		# than as an error. The align tool used to emit `<lms-align>`.
		out = self._text(self._payload('<lms-align style="text-align: center;">x</lms-align>'))
		self.assertEqual(out, "x")

	def test_still_strips_a_script(self):
		out = self._text(self._payload('ok<script>alert(1)</script><img src="x" onerror="alert(1)">'))
		self.assertNotIn("<script", out)
		self.assertNotIn("onerror", out)
		self.assertIn("ok", out)

	def test_keeps_text_without_markup_that_is_not_json(self):
		for raw in ('{"blocks":[{"da', "https://frappe.io/lesson", None):
			with self.subTest(raw=raw):
				self.assertEqual(sanitize_editorjs(raw), raw)

	def test_escapes_markup_that_is_not_json(self):
		raw = "<img src=x onerror=alert(1)> & <script>alert(1)</script>"
		out = sanitize_editorjs(raw)
		self.assertEqual(out, escape_html(raw))
		self.assertEqual(html.unescape(out), raw)

	def test_escapes_a_row_the_repair_cannot_fix(self):
		raw = '{"blocks":[{"data":{"text":"<img src=x onerror=alert(1)>'
		self.assertEqual(sanitize_editorjs(raw), escape_html(raw))

	def test_escaped_text_is_not_escaped_again(self):
		once = sanitize_editorjs("<b>a</b> &amp; b")
		self.assertEqual(sanitize_editorjs(once), once)

	def test_drops_a_key_with_markup(self):
		self.assertEqual(json.loads(sanitize_editorjs('{"<svg onload=alert(1)>": "x", "a": 1}')), {"a": 1})

	def test_a_key_with_markup_cannot_replace_a_real_one(self):
		real = [{"type": "paragraph", "data": {"text": "real"}}]
		raw = json.dumps({"blocks": real, "blocks<script></script>": [{"type": "paragraph"}]})
		self.assertEqual(json.loads(sanitize_editorjs(raw))["blocks"], real)

	def test_escapes_content_that_nests_too_deeply(self):
		for depth in (MAX_EDITORJS_DEPTH + 5, 1500):
			raw = "[" * depth + '"<b>x</b>"' + "]" * depth
			with self.subTest(depth=depth):
				self.assertEqual(sanitize_editorjs(raw), escape_html(raw))

	def test_repair_rules_match_the_frontend(self):
		"""`SANITISER_ARTEFACTS` is kept twice, here and in lessonForm.ts, which
		repairs on read. The two must undo exactly the same patterns."""
		source = (Path(lms.__file__).parent.parent / "frontend/src/utils/lessonForm.ts").read_text()
		block = source[source.index("const SANITISER_ARTEFACTS") :].split("\n]\n", 1)[0]
		frontend = [
			# JS string literal to its value, then `$1` to Python's `\1`.
			(pattern, replacement.replace("\\\\", "\\").replace("$1", "\\1"))
			for pattern, replacement in re.findall(r"\[/(.+?)/g, '(.+?)'\]", block)
		]
		backend = [
			(pattern.pattern, replacement.replace("\\\\", "\\"))
			for pattern, replacement in SANITISER_ARTEFACTS
		]
		self.assertTrue(frontend, "could not read SANITISER_ARTEFACTS from lessonForm.ts")
		self.assertEqual(frontend, backend)

	def test_repairs_a_row_the_old_sanitiser_mangled(self):
		"""Rows saved before `ignore_xss_filter` had their attribute quotes rewritten
		to `\\&quot;`. They are repaired, not cleaned as HTML, so a title-only save
		keeps the lesson readable."""
		raw = (
			'{"blocks":[{"data":{"text":"<a href="\\&quot;https://frappe.io/\\&quot;" '
			'rel="noopener noreferrer">here</a>"}}]}'
		)
		self.assertEqual(self._text(raw), '<a href="https://frappe.io/" rel="noopener noreferrer">here</a>')


class TestEditorJsEmbedSources(unittest.TestCase):
	"""An embed block's `data.embed` becomes an iframe `src`, so only external http(s) URLs are kept."""

	def _kept(self, embed, service="drive"):
		block = {"type": "embed", "data": {"service": service, "source": "x", "embed": embed}}
		raw = json.dumps({"blocks": [{"type": "paragraph", "data": {"text": "a"}}, block]})
		return [b["type"] for b in json.loads(sanitize_editorjs(raw))["blocks"]] == ["paragraph", "embed"]

	def test_drops_non_http_schemes(self):
		for embed in (
			"javascript:alert(document.domain)//x",
			"JaVaScRiPt:alert(1)",
			" javascript:alert(1)",
			"java\tscript:alert(1)",
			"javascript&colon;alert(1)",
			"data:text/html,%3Cscript%3Ealert(1)%3C/script%3E",
			"vbscript:msgbox(1)",
			"https&#58;//evil.example",
			"https:\t//evil.example",
			"/files/page.html",
			"//evil.example/x",
			"https://[broken",
			"",
			None,
		):
			with self.subTest(embed=embed):
				self.assertFalse(self._kept(embed))

	def test_drops_a_frame_of_the_site_itself(self):
		site = frappe.local.site
		for embed in (
			f"https://{site}/files/page.html",
			f"http://{site.upper()}:8000/x",
			f"https://u@{site}/x",
		):
			with self.subTest(embed=embed):
				self.assertFalse(self._kept(embed))

	def test_drops_a_backslash_that_hides_the_host(self):
		self.assertFalse(self._kept(f"https://{frappe.local.site}\\@evil.example/x"))

	def test_keeps_external_http_urls(self):
		for embed in (
			"https://drive.google.com/file/d/1A2B/preview",
			"HTTPS://player.vimeo.com/video/1?h=ab",
			"http://codepen.io/a/embed/b?height=300&theme-id=0",
		):
			with self.subTest(embed=embed):
				self.assertTrue(self._kept(embed))

	def test_keeps_a_bare_youtube_video_id(self):
		self.assertTrue(self._kept("QhA4h6qD4wY", service="youtube"))
		self.assertFalse(self._kept("QhA4h6qD4wY"))
		self.assertFalse(self._kept("javascript:alert(1)", service="youtube"))


class TestCourseLocalization(BaseTestUtils):
	"""learning-services#738: the public face of a course — title, summary,
	description — in the reader's language when the course has a translation
	into it. Lessons and the author's form stay Russian."""

	FIELD = "course_translations"
	TITLE = "Курс для проверки перевода"
	SUMMARY = "Краткое описание курса"
	DESCRIPTION = "Подробное описание курса"
	EN = {
		"title": "Translation Test Course",
		"short_introduction": "A short course summary",
		"description": "<p>A detailed course description</p>",
		"objectives": ["Read the course in English"],
	}

	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		# Our app adds the field; a site with Learning alone has none, so the test
		# brings its own and takes it away again.
		cls.created_field = not frappe.get_meta("LMS Course").has_field(cls.FIELD)
		cls.created_column = cls.created_field and not frappe.db.has_column("LMS Course", cls.FIELD)
		if cls.created_field:
			create_custom_field(
				"LMS Course",
				{"fieldname": cls.FIELD, "label": "Course Translations", "fieldtype": "JSON", "hidden": 1},
			)

	@classmethod
	def tearDownClass(cls):
		if cls.created_field:
			frappe.delete_doc("Custom Field", f"LMS Course-{cls.FIELD}", force=True)
			if cls.created_column:
				frappe.db.sql_ddl(f"ALTER TABLE `tabLMS Course` DROP COLUMN `{cls.FIELD}`")
			frappe.clear_cache(doctype="LMS Course")
		super().tearDownClass()

	def setUp(self):
		super().setUp()
		self.lang = frappe.local.lang
		course = frappe.new_doc("LMS Course")
		course.update(
			{
				"title": self.TITLE,
				"short_introduction": self.SUMMARY,
				"description": self.DESCRIPTION,
				"published": 1,
				"instructors": [{"instructor": "Administrator"}],
			}
		)
		course.insert()
		self.course = course.name
		# The reader is a guest, whose language is `frappe.local.lang`: a
		# signed-in reader's is the profile's (`get_reader_lang`).
		self.user = frappe.session.user
		frappe.set_user("Guest")

	def tearDown(self):
		frappe.set_user(self.user)
		frappe.local.lang = self.lang
		super().tearDown()

	def _translate(self, translations):
		value = translations if isinstance(translations, str) else json.dumps(translations)
		frappe.db.set_value("LMS Course", self.course, self.FIELD, value)

	def _assert_russian(self, course):
		self.assertEqual(course.title, self.TITLE)
		self.assertEqual(course.short_introduction, self.SUMMARY)
		self.assertIn(self.DESCRIPTION, course.description)

	def _card(self):
		cards = get_courses(filters={"name": self.course})
		self.assertEqual(len(cards), 1)
		return cards[0]

	def test_without_a_translation_the_course_is_unchanged(self):
		frappe.local.lang = "en"
		for course in (get_course_details(self.course), self._card()):
			self._assert_russian(course)
			self.assertNotIn(self.FIELD, course)

	def test_an_empty_translation_changes_nothing(self):
		frappe.local.lang = "en"
		self._translate({"en": {"title": "", "short_introduction": "  "}})
		self._assert_russian(get_course_details(self.course))

	def test_an_english_reader_gets_the_english_course(self):
		frappe.local.lang = "en"
		self._translate({"en": self.EN})
		for course in (get_course_details(self.course), self._card()):
			self.assertEqual(course.title, self.EN["title"])
			self.assertEqual(course.short_introduction, self.EN["short_introduction"])
			self.assertEqual(course.description, self.EN["description"])

	def test_a_regional_variant_falls_back_to_its_language(self):
		frappe.local.lang = "en-US"
		self._translate({"en": self.EN})
		self.assertEqual(get_course_details(self.course).title, self.EN["title"])

	def test_a_russian_reader_gets_the_russian_course(self):
		frappe.local.lang = "ru"
		self._translate({"en": self.EN})
		self._assert_russian(get_course_details(self.course))
		self._assert_russian(self._card())

	def test_a_russian_entry_is_not_read(self):
		self._translate({"ru": {"title": "Другое название"}, "en": self.EN})
		for lang in ("ru", "ru-RU"):
			with self.subTest(lang=lang):
				frappe.local.lang = lang
				self._assert_russian(get_course_details(self.course))
				self._assert_russian(self._card())

	def test_a_partial_translation_replaces_only_what_it_has(self):
		frappe.local.lang = "en"
		self._translate({"en": {"title": self.EN["title"]}})
		course = get_course_details(self.course)
		self.assertEqual(course.title, self.EN["title"])
		self.assertEqual(course.short_introduction, self.SUMMARY)
		self.assertIn(self.DESCRIPTION, course.description)

	def test_translations_of_the_wrong_shape_are_ignored(self):
		frappe.local.lang = "en"
		for raw in ('["en"]', '{"en": "Broken"}', '{"en": {"title": 7}}', "null"):
			with self.subTest(raw=raw):
				self._translate(raw)
				self._assert_russian(get_course_details(self.course))

	def test_unreadable_translations_are_ignored(self):
		# A JSON column refuses this; a text one would not.
		frappe.local.lang = "en"
		course = frappe._dict(title=self.TITLE, course_translations='{"en": {"title": "Broken"')
		self.assertEqual(localize_course(course), {"title": self.TITLE})

	def test_the_raw_translations_do_not_reach_the_page(self):
		frappe.local.lang = "en"
		self._translate({"en": self.EN})
		self.assertNotIn(self.FIELD, get_course_details(self.course))
		self.assertNotIn(self.FIELD, self._card())

	def test_the_document_keeps_the_russian_text(self):
		frappe.local.lang = "en"
		self._translate({"en": self.EN})
		get_course_details(self.course)
		self._card()
		# The author's form loads the document itself.
		self.assertEqual(frappe.get_doc("LMS Course", self.course).title, self.TITLE)

	def test_a_translated_description_is_sanitized(self):
		frappe.local.lang = "en"
		self._translate({"en": {"description": '<p>Hi</p><script>alert("x")</script>'}})
		self.assertNotIn("<script", get_course_details(self.course).description)

	def test_an_unclosed_tag_is_sanitized_too(self):
		# BeautifulSoup finds no tag in it, so sanitize_html alone would pass it.
		frappe.local.lang = "en"
		self._translate({"en": {"title": "<img src=x onerror=alert(1)//"}})
		self.assertNotIn("onerror", get_course_details(self.course).title)

	def test_plain_text_is_not_escaped(self):
		frappe.local.lang = "en"
		self._translate({"en": {"title": "Sales & Marketing"}})
		self.assertEqual(get_course_details(self.course).title, "Sales & Marketing")

	def test_the_page_meta_is_in_the_readers_language(self):
		from lms.www._lms import get_meta_from_document

		frappe.local.lang = "en"
		self._translate({"en": self.EN})
		meta = get_meta_from_document(f"courses/{self.course}")
		self.assertEqual(meta["title"], self.EN["title"])
		self.assertEqual(meta["description"], "A detailed course description")

	def test_learning_alone_reads_no_translations(self):
		with patch("lms.lms.utils.frappe.get_meta") as get_meta:
			get_meta.return_value.has_field.return_value = False
			self.assertEqual(course_translation_fields(), [])

	def test_a_course_without_the_key_is_left_alone(self):
		frappe.local.lang = "en"
		course = frappe._dict(title=self.TITLE)
		self.assertEqual(localize_course(course), {"title": self.TITLE})
		self.assertEqual(localize_course({}), {})


class TestProgramAndCategoryLocalization(BaseTestUtils):
	"""learning-services#881: a program's title and description and a
	category's title in the reader's language, as a course's are (#738). The
	names — and so links and the catalog filter — stay Russian."""

	PROGRAM_FIELD = "program_translations"
	CATEGORY_FIELD = "category_translations"
	TITLE = "Программа для проверки перевода"
	DESCRIPTION = "Описание программы для проверки перевода"
	CATEGORY = "Категория для проверки перевода"
	EN = {"title": "Translation Test Program", "description": "A program to test translations"}
	EN_CATEGORY = "Translation Test Category"

	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		# Our app adds the fields; a site with Learning alone has none, so the
		# test brings its own and takes them away again.
		cls.created = []
		for doctype, field in (("LMS Program", cls.PROGRAM_FIELD), ("LMS Category", cls.CATEGORY_FIELD)):
			if frappe.get_meta(doctype).has_field(field):
				continue
			created_column = not frappe.db.has_column(doctype, field)
			create_custom_field(
				doctype,
				{
					"fieldname": field,
					"label": field.replace("_", " ").title(),
					"fieldtype": "JSON",
					"hidden": 1,
				},
			)
			cls.created.append((doctype, field, created_column))

	@classmethod
	def tearDownClass(cls):
		for doctype, field, created_column in cls.created:
			frappe.delete_doc("Custom Field", f"{doctype}-{field}", force=True)
			if created_column:
				frappe.db.sql_ddl(f"ALTER TABLE `tab{doctype}` DROP COLUMN `{field}`")
			frappe.clear_cache(doctype=doctype)
		super().tearDownClass()

	def setUp(self):
		super().setUp()
		# Rolled back rather than deleted: a program with members does not
		# delete cleanly.
		self.addCleanup(frappe.db.rollback)
		self.lang = frappe.local.lang
		self.user = frappe.session.user
		# A program is named by its title: a suffix keeps a leftover from an
		# earlier run from clashing.
		self.title = f"{self.TITLE} {frappe.generate_hash(length=6)}"
		if not frappe.db.exists("LMS Category", self.CATEGORY):
			frappe.get_doc({"doctype": "LMS Category", "category": self.CATEGORY}).insert(
				ignore_permissions=True
			)
		course = frappe.new_doc("LMS Course")
		course.update(
			{
				"title": f"Курс программы {frappe.generate_hash(length=6)}",
				"short_introduction": "Краткое описание",
				"description": "Подробное описание",
				"category": self.CATEGORY,
				"published": 1,
				"instructors": [{"instructor": "Administrator"}],
			}
		)
		course.insert()
		self.course = course.name
		self.program = (
			frappe.get_doc(
				{
					"doctype": "LMS Program",
					"title": self.title,
					"description": self.DESCRIPTION,
					"published": 1,
					"program_courses": [{"course": course.name}],
				}
			)
			.insert()
			.name
		)
		# The reader is a guest, whose language is `frappe.local.lang`.
		frappe.set_user("Guest")

	def tearDown(self):
		frappe.set_user(self.user)
		frappe.local.lang = self.lang
		super().tearDown()

	def _translate_program(self, translations):
		frappe.db.set_value("LMS Program", self.program, self.PROGRAM_FIELD, json.dumps(translations))

	def _translate_category(self, translations):
		frappe.db.set_value("LMS Category", self.CATEGORY, self.CATEGORY_FIELD, json.dumps(translations))

	def _published(self):
		programs = [p for p in get_programs()["published"] if p.name == self.program]
		self.assertEqual(len(programs), 1)
		return programs[0]

	def _category_label(self):
		options = [o for o in get_course_categories() if o["value"] == self.CATEGORY]
		self.assertEqual(len(options), 1)
		return options[0]["label"]

	def _assert_russian(self, program):
		self.assertEqual(program.name, self.program)
		self.assertEqual(program.title, self.title)
		self.assertEqual(program.description, self.DESCRIPTION)
		self.assertNotIn(self.PROGRAM_FIELD, program)

	def test_without_a_translation_the_program_is_unchanged(self):
		frappe.local.lang = "en"
		for program in (get_program_details(self.program), self._published()):
			self._assert_russian(program)

	def test_an_english_reader_gets_the_english_program(self):
		frappe.local.lang = "en"
		self._translate_program({"en": self.EN})
		for program in (get_program_details(self.program), self._published()):
			self.assertEqual(program.title, self.EN["title"])
			self.assertEqual(program.description, self.EN["description"])
			# The link stays the program's own name.
			self.assertEqual(program.name, self.program)
			self.assertNotIn(self.PROGRAM_FIELD, program)

	def test_a_regional_variant_falls_back_to_its_language(self):
		frappe.local.lang = "en-US"
		self._translate_program({"en": self.EN})
		self.assertEqual(get_program_details(self.program).title, self.EN["title"])

	def test_a_russian_reader_gets_the_russian_program(self):
		self._translate_program({"ru": {"title": "Другое название"}, "en": self.EN})
		frappe.local.lang = "ru"
		for program in (get_program_details(self.program), self._published()):
			self._assert_russian(program)

	def test_an_empty_translation_changes_nothing(self):
		frappe.local.lang = "en"
		self._translate_program({"en": {"title": "", "description": "  "}})
		self._assert_russian(get_program_details(self.program))

	def test_a_partial_translation_replaces_only_what_it_has(self):
		frappe.local.lang = "en"
		self._translate_program({"en": {"title": self.EN["title"]}})
		program = get_program_details(self.program)
		self.assertEqual(program.title, self.EN["title"])
		self.assertEqual(program.description, self.DESCRIPTION)

	def test_the_enrolled_list_is_localized(self):
		frappe.set_user("Administrator")
		student = self._create_user(
			f"program-tr-{frappe.generate_hash(length=6)}@example.com", "Program", "Reader", ["LMS Student"]
		).name
		# A signed-in reader reads in the profile's language.
		frappe.db.set_value("User", student, "language", "en")
		frappe.clear_document_cache("User", student)
		self._translate_program({"en": self.EN})
		frappe.set_user(student)
		enroll_in_program(self.program)

		programs = get_programs()
		enrolled = [p for p in programs["enrolled"] if p.name == self.program]
		self.assertEqual(len(enrolled), 1)
		self.assertEqual(enrolled[0].title, self.EN["title"])
		self.assertEqual(enrolled[0].description, self.EN["description"])
		self.assertNotIn(self.PROGRAM_FIELD, enrolled[0])
		self.assertNotIn(self.program, [p.name for p in programs["published"]])

	def test_the_document_keeps_the_russian_text(self):
		frappe.local.lang = "en"
		self._translate_program({"en": self.EN})
		get_program_details(self.program)
		self.assertEqual(frappe.db.get_value("LMS Program", self.program, "title"), self.title)

	def test_an_english_reader_gets_the_english_category(self):
		frappe.local.lang = "en"
		self._translate_category({"en": {"title": self.EN_CATEGORY}})
		self.assertEqual(self._category_label(), self.EN_CATEGORY)
		course = get_course_details(self.course)
		self.assertEqual(course.category_label, self.EN_CATEGORY)
		# The catalog filters by the category itself.
		self.assertEqual(course.category, self.CATEGORY)
		self.assertNotIn(self.CATEGORY_FIELD, course)

	def test_a_program_course_carries_the_category_label(self):
		frappe.local.lang = "en"
		self._translate_category({"en": {"title": self.EN_CATEGORY}})
		[course] = get_program_details(self.program).courses
		self.assertEqual(course.category_label, self.EN_CATEGORY)

	def test_a_russian_reader_gets_the_russian_category(self):
		self._translate_category({"ru": {"title": "Другая"}, "en": {"title": self.EN_CATEGORY}})
		frappe.local.lang = "ru"
		self.assertEqual(self._category_label(), self.CATEGORY)
		self.assertEqual(get_course_details(self.course).category_label, self.CATEGORY)

	def test_an_untranslated_category_shows_itself(self):
		frappe.local.lang = "en"
		for translations in (
			None,
			{},
			{"en": {"title": ""}},
			{"en": {"title": "  "}},
			{"de": {"title": "X"}},
		):
			with self.subTest(translations=translations):
				self._translate_category(translations)
				self.assertEqual(self._category_label(), self.CATEGORY)
				self.assertEqual(get_course_details(self.course).category_label, self.CATEGORY)

	def test_learning_alone_reads_no_translations(self):
		with patch("lms.lms.utils.frappe.get_meta") as get_meta:
			get_meta.return_value.has_field.return_value = False
			self.assertEqual(program_translation_fields(), [])
			self.assertEqual(category_translation_fields(), [])

	def test_without_the_fields_everything_is_russian(self):
		# What a site without our app gets: no column is read, nothing breaks.
		self._translate_program({"en": self.EN})
		self._translate_category({"en": {"title": self.EN_CATEGORY}})
		frappe.local.lang = "en"
		with patch("lms.lms.utils.translation_fields", return_value=[]):
			for program in (get_program_details(self.program), self._published()):
				self._assert_russian(program)
			self.assertEqual(self._category_label(), self.CATEGORY)
			self.assertEqual(get_course_details(self.course).category_label, self.CATEGORY)

	def test_a_program_without_the_key_is_left_alone(self):
		frappe.local.lang = "en"
		program = frappe._dict(title=self.TITLE)
		self.assertEqual(localize_program(program), {"title": self.TITLE})
		self.assertEqual(localize_program({}), {})
		self.assertIsNone(get_category_label(None))
