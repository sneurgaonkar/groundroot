import { defineErrors } from "../core/errors.ts";

defineErrors({
  fact_changed: { status: 409, what: "Someone else changed this fact while you had it open.", next: "Your text is still here. Compare it with the newest version, then save again if yours should replace it." },
  fact_exists: { status: 409, what: "There is already a fact or a draft with this name.", next: "Edit that one, or choose another name." },
  fact_value: { status: 400, what: "A detail of this fact can't be used.", next: "Check the marked fields and try again." },
  fact_not_draft: { status: 409, what: "This draft was already approved or set aside.", next: "Reload the page to see where it stands." },
  approval_stale: { status: 409, what: "The approved version changed after you opened this page, so nothing was approved.", next: "Reload the page and compare the two again." },
  person_unknown: { status: 409, what: "The owner you chose isn't in this workspace any more.", next: "Choose someone else as the owner." },
  decision_closed: { status: 409, what: "This question has already been answered.", next: "Reload the page to see what is still open." },
  decision_stale: { status: 409, what: "A fact in this question has changed since it was asked, so nothing was done.", next: "Reload the page and look at the fact as it is now." },
  document_changed: { status: 409, what: "Someone else saved this document while you had it open.", next: "Your text is still here. Copy it, open the newest version, and bring over what you need." },
  document_exists: { status: 409, what: "There is already a document at this address.", next: "Edit that one, or choose another title." },
  import_empty: { status: 400, what: "There are no Markdown files in this file.", next: "Choose the .zip that a brain export gave you, or one .md file from it." },
  import_unreadable: { status: 400, what: "We couldn't open this file.", next: "Choose a .zip or .md file. If it's a .zip, make it again and try once more." },
  import_too_large: { status: 413, what: "This file holds too much for one import.", next: "Split it: up to 1,000 facts, 200 documents and 10 MB at a time." },
  import_stale: { status: 409, what: "The brain has changed since this preview, or this import already went through. Nothing was saved now.", next: "Choose the file again to see what is still different." },
  website_address: { status: 400, what: "We can't read that address.", next: "Enter the address of a public website that starts with https, such as https://quillmere.example." },
  website_robots: { status: 409, what: "This website asks programs not to read it, so we didn't.", next: "Copy the facts in by hand, or ask whoever runs the website to allow \"Groundroot\" in its robots.txt." },
  website_unreachable: { status: 503, what: "We couldn't read any page of that website.", next: "Check that the address opens in your browser, then try again." },
  website_no_text: { status: 409, what: "We opened the website but found almost no text on it.", next: "Some websites build their pages in the browser, which we can't read. Try another page of it, or add the facts by hand." },
  website_ai_failed: { status: 503, what: "We read the website, but the AI didn't finish its suggestions.", next: "Try again in a few minutes, or add the facts by hand. Nothing was saved." },
});
