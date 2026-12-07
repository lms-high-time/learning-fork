"""The server-rendered #seo-content block of the SPA page (learning-services#903).

Crawlers that do not run JavaScript read only this block. The template is the
SPA's `frontend/index.html`, which the build copies to `lms/www/_lms.html`; the
test renders the source, so it does not depend on a build.
"""

import frappe
from frappe.tests import UnitTestCase

HOSTILE = '<img src=x onerror="alert(1)">'


def render(**context) -> str:
	path = frappe.get_app_path("lms", "..", "frontend", "index.html")
	with open(path, encoding="utf-8") as template:
		html = template.read()
	block = html[
		html.index('<div id="seo-content">') : html.index("</div>", html.index('<div id="seo-content">'))
	]
	meta = frappe._dict(title="Course", description="About", link="/lms/courses/c")
	return frappe.render_template(block, {"meta": meta, **context})


class TestSeoContent(UnitTestCase):
	def test_sections_render_headings_text_and_linked_items(self):
		html = render(
			seo={
				"sections": [
					{
						"heading": "Courses",
						"items": [{"text": "First", "href": "/lms/courses/a", "note": "Soon"}],
					},
					{"heading": "Goals", "text": "Intro", "items": [{"text": "Plain goal"}]},
				]
			}
		)

		self.assertIn("<h2>Courses</h2>", html)
		self.assertIn('<a href="/lms/courses/a">First</a> — Soon', html)
		self.assertIn("<h2>Goals</h2>", html)
		self.assertIn("<p>Intro</p>", html)
		self.assertIn("Plain goal", html)

	def test_without_seo_the_block_keeps_title_and_description_only(self):
		html = render()

		self.assertNotIn("<h2>", html)
		self.assertIn("About", html)

	def test_every_value_is_escaped(self):
		"""Frappe's Jinja does not autoescape, and course texts come from authors."""
		html = render(
			seo={
				"sections": [
					{
						"heading": HOSTILE,
						"text": HOSTILE,
						"items": [{"text": HOSTILE, "href": f'"{HOSTILE}', "note": HOSTILE}],
					}
				]
			}
		)

		self.assertNotIn("<img", html)
		self.assertIn("&lt;img", html)
