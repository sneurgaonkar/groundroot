# How Groundroot looks

The rules for every page. The styles are in `src/web/styles.css`, the parts in `src/web/parts.tsx`, and the icons in `src/web/icons.tsx`. A page puts those parts together, and has no look of its own.

## What we're after

A marketer opens Groundroot between two meetings. In five seconds they should know whether something needs them, and in one click where to go. So:

1. **The answer first.** The first thing on a page is what it wants you to know: a sentence, a number or a list of what waits. Settings, dates and explanations come after.
2. **One thing leads.** Each page has one main button, one lead sentence and one largest number at most. If everything is loud, nothing is.
3. **Say it short.** A label is one to three words. A note is one sentence. Longer explanations wait behind "What it means".
4. **Calm until it matters.** Gray and white by default. Color only means something: green for where you are and what you can do, amber for late or unsure, red for broken.
5. **Same thing, same place.** Whoever knows one report can read all of them.

## Rules for using it

From the [Laws of UX](https://lawsofux.com/), the ones that decide something here. Check each new page against them.

| Law | What we do |
|---|---|
| [Occam's razor](https://lawsofux.com/occams-razor/) | Take away each part and ask what someone would miss. If the answer is nothing, it stays away. The same fact stands in one place: Home says what stands out, Numbers looks up |
| [Hick's law](https://lawsofux.com/hicks-law/) and [choice overload](https://lawsofux.com/choice-overload/) | One main button on a page. What few people need waits behind Manage or Settings |
| [Miller's law](https://lawsofux.com/millers-law/) and [chunking](https://lawsofux.com/chunking/) | At most five entries in a group of the menu, and a heading for each group |
| [Jakob's law](https://lawsofux.com/jakobs-law/) | Things are where other apps have them: your account on the top right, search with Command and K, the menu on the left |
| [Tesler's law](https://lawsofux.com/teslers-law/) | The app does the hard part. It picks the week, the usual level and the likely website, and people only check |
| [Paradox of the active user](https://lawsofux.com/paradox-of-the-active-user/) | Nobody reads first. An explanation stands where the decision is made, such as what a tool shares in the dialog that connects it, and not on every line of a list |
| [Von Restorff effect](https://lawsofux.com/von-restorff-effect/) | Only one thing on a page is large or green |
| [Fitts's law](https://lawsofux.com/fittss-law/) | A button is at least 24 pixels high, 36 on a phone, and stands next to what it changes |
| [Doherty threshold](https://lawsofux.com/doherty-threshold/) | Something moves within 400 milliseconds: the frame of the page, then its data |
| [Goal-gradient effect](https://lawsofux.com/goal-gradient-effect/) | Setting up shows which steps are done and how many are left |

## One sheet, no boxes

A page is one white sheet. Nothing on it sits in a box, floats on a shadow or stands on a tinted square. What belongs together is held together by order, space and one hairline.

- **A line starts each part.** On a wide screen its title stands in the margin on the left, and the content on the right. Whoever looks for something runs down the margin. Strips of numbers use the full width, and in a narrow column titles stand on top.
- **One large moment.** Home, a report and a review open with one sentence in large letters. Nothing else on the page comes near its size.
- **Counts and dates lead a line.** In a list, what stands in front is the number of things or the day, not an icon for decoration.
- **Say a thing once.** If the sentence says "Below the usual 56", there is no label "Below usual" beside it.
- **A tool we connect to shows its own logo,** in its own colors and at the size of an icon. In the dark it stands on white, because some logos are black. Anything else has a sign from `icons.tsx`. Where the logos come from stands in `src/modules/connections/logos/README.md`.
- Gray areas are only for what someone else wrote: a quote, a line from a page, code.
- Corners are 6 pixels on controls and 8 on dialogs. Columns and bars are nearly square.

## Light and dark

Light is the standard for everyone, whatever their computer is set to. The switch behind your initials, on the top right, turns on dark, and this browser remembers it. Dark has colors picked for it and isn't an inverted copy. `public/theme.js` sets it before the first paint.

## Color

Named by job, so that dark only changes values. Most of a page has no color at all, so that green, amber and red are seen.

| Name | Light | Dark | Only for |
|---|---|---|---|
| `--canvas` | `#f4f4f2` | `#0c0e0d` | The menu |
| `--page` | `#ffffff` | `#121413` | The sheet: every page, field and dialog |
| `--ground` | `#f4f4f2` | `#1b1e1c` | Hover, quotes, code |
| `--ink`, `--soft` | `#131514`, `#5d615e` | `#eceeec`, `#a2a7a3` | Text, and text that supports it |
| `--line`, `--edge` | `#e3e4e1`, `#888d89` | `#292d2a`, `#737a75` | Hairlines, and the edge of a field |
| `--accent`, `--tint` | `#0a6640`, `#e9f2ec` | `#6fcf9d`, `#18291f` | The main button, links, the newest week in a chart |
| `--chart-past` | `#c9ceca` | `#3f4541` | Every other week, and bars in tables |
| `--warn`, `--bad` | `#7d4e00`, `#a72b19` | `#efc277`, `#f49d8b` | Late or unsure, and broken |

Text has a contrast of at least 4.5 to 1, and the edge of a field 3 to 1. Color never stands alone: a word or a sign says the same.

## Type

The letters of the person's own computer. They load at once, and every license allows it. Numbers all have the same width, so that they line up.

| Use | Size | Weight |
|---|---|---|
| The opening of Home | 24 to 36, with the width | 550 |
| Lead sentence of a report | 22 to 30, with the width | 550 |
| Page title | 22 | 600 |
| A number in a strip | 28 | 550 |
| Title of a part | 15 | 600 |
| Text | 14.5 | 400 |
| Labels, notes, tables | 13 | 400 to 550 |

Size and weight do the work that boxes did. Sentence case everywhere. No line of text is longer than 42 rem.

## Space

Steps of 4: 4, 8, 12, 16, 24, 36. A page is at most 80 rem wide, and starts right beside the menu.

## The parts

- **Menu.** A small icon and one or two words, close together. Where you are has a gray background. Four short groups: what happened, customers, marketing, set up. No group has more than five. What owners seldom open, such as People and Runs, stands under Settings.
- **Top bar.** Ask AI, and your initials with everything about you: settings, dark mode, signing out. Ask opens at the right of the page, so that you can read the page while you ask. On a phone it is a page.
- **One box for everything.** Command and K, or Control and K, finds a page, presses any button of the page you're on, starts what another page does and takes a question. Before you type it shows only a few things, and never a copy of the menu.
- **Buttons.** One main button for each page or dialog. The others have a thin edge. Quiet ones are only words. A button says what happens: "Connect HubSpot", never "OK".
- **Strip of numbers.** Side by side, with a hairline between them: name, number, one sentence against the usual level, and a thin line for the last weeks. An arrow stands only before what is unusual.
- **States.** A small sign and a word, without a background.
- **Tables.** Names on the left, numbers on the right. Rows light up under the pointer. A table that is too wide scrolls inside its own area.
- **Charts.** Every week is gray except the newest, or the one under the pointer. A dashed line is the usual level. Every value is one press away in a table, with a "Show as table" button that says whether it is open. Never two scales in one chart.
- **Dialogs.** Title, a short form, and the buttons at the bottom right. One question for each step.
- **Tools you connect.** A list by kind, one line for each: name, what it brings, one button. Connected ones come first.

## Every page has four more looks

- **Loading:** gray shapes where the content will be. Never a spinner. A page that was open before is there at once, and what changed comes in by itself. `useLoad` does this. A page also starts to load when someone points at its link: `src/web/early.ts`. What a new page of its own asks for goes into `src/web/questions.ts`; the pages of a module need nothing. A form that starts from what was loaded must never start from an old answer, so its question is on the list in `src/web/kept.ts`.
- **Empty:** what this page is for, and one button that gets you started.
- **Error:** what happened, what to do next, and a button to try again. What still works stays on the page.
- **Late:** the old data stays, with a label that says from when it is.

## Motion

Only to show what changed: 120 milliseconds for hover and switches, 180 for a dialog. None for people who asked their computer for less motion.

## Before you call it done

- It reads well in light, in dark, on a phone of 390 pixels and at 320.
- Everything works by keyboard, and you always see where you are.
- Someone who never saw the page can say what it is for in five seconds.
- `npm run test:browser` passes. With `SHOTS=<folder>` it also leaves pictures to look at.

## What we looked at

Looked up on Mobbin in December 2026. We took ideas, and never pictures, words or code.

| From | What we took |
|---|---|
| [Framer](https://mobbin.com/screens/27a96864-839c-45f8-b1f4-479672827122) | A flat strip of numbers above one chart, lists in pairs |
| [Stripe](https://mobbin.com/screens/ec4bf8ef-b6b8-4fb7-b866-293ac767904e) | One sheet, with parts told apart by a line and a title |
| Linear, [projects](https://mobbin.com/screens/3d3a4fae-d824-440a-961b-001c6b715a4a) and [issues](https://mobbin.com/screens/46088879-314c-405c-88b5-eb7820c05efb) | Close lines, small icons, a compact menu |
| [Profound](https://mobbin.com/screens/5c9e8405-3355-4b9b-88b6-70f539560476) | The table comes first, and the chart serves it |
| [Customer.io](https://mobbin.com/screens/df76a25a-de13-43d0-938b-9769ec91ac14) | A long menu made easy by groups |
| [Clay](https://mobbin.com/screens/d2e3fb23-922d-4b6a-9d65-fd9abf5570c6) | A calm sign-in beside one strong picture |
