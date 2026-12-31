# How Groundroot looks

The rules for every page. The styles are in `src/web/styles.css`, the parts in `src/web/parts.tsx`, and the icons in `src/web/icons.tsx`. A page puts those parts together, and has no look of its own.

## What we're after

A marketer opens Groundroot between two meetings. In five seconds they should know whether something needs them, and in one click where to go. So:

1. **The answer first.** The first thing on a page is what it wants you to know: a sentence, a number or a list of what waits. Settings, dates and explanations come after.
2. **One thing leads.** Each page has one main button, one lead sentence and one largest number at most. If everything is loud, nothing is.
3. **Say it short.** A label is one to three words. A note is one sentence. Longer explanations wait behind "What it means".
4. **Calm until it matters.** Gray and white by default. Color only means something: green for where you are and what you can do, amber for late or unsure, red for broken.
5. **Same thing, same place.** Whoever knows one report can read all of them.

## Surfaces

Three layers, and no more. The **canvas** is the quiet background, and holds the menu. A **card** is white, with a hairline edge and a very soft shadow. An **inset** is a sunken gray area inside a card, for code, quotes and examples.

- One card holds one topic: its title on top, one sentence under it if needed, then the content over the full width.
- Never put a card in a card. Inside, use space or a hairline.
- Corners are 12 pixels on cards, 8 on controls and 6 on small labels.

## Color

Named by job, so that dark mode only changes values. Dark mode has colors picked for it and isn't an inverted copy.

| Name | Light | Dark | Only for |
|---|---|---|---|
| `--canvas` | `#f6f7f5` | `#0e1210` | Behind everything |
| `--page` | `#ffffff` | `#161b18` | Cards, fields, dialogs |
| `--ground` | `#f0f2ee` | `#1d2420` | Insets, hover |
| `--ink`, `--soft` | `#161c18`, `#59645d` | `#e8ece8`, `#a3aea6` | Text, and text that supports it |
| `--line`, `--edge` | `#e3e7e1`, `#87918a` | `#2a322d`, `#737e77` | Hairlines, and the edge of a field |
| `--accent`, `--tint` | `#176b46`, `#e6f2ea` | `#74d0a0`, `#1a3226` | The main button, links, where you are |
| `--warn`, `--bad` | `#7d4e00`, `#a72b19` | `#efc277`, `#f49d8b` | Late or unsure, and broken |

Text has a contrast of at least 4.5 to 1, and the edge of a field 3 to 1. Color never stands alone: a word or a sign says the same.

## Type

The letters of the person's own computer. They load at once, and every license allows it. Numbers in tables and cards all have the same width, so that they line up.

| Use | Size | Weight |
|---|---|---|
| Page title | 24 | 650 |
| Lead sentence of a report | 20 | 600 |
| Number in a card | 28 | 650 |
| Card title | 16 | 650 |
| Text | 15 | 400 |
| Labels, notes, tables | 13.5 | 400 to 550 |

Sentence case everywhere. No line of text is longer than 42 rem.

## Space

Steps of 4: 4, 8, 12, 16, 24, 32. Cards are 16 apart and have 24 inside, or 16 on a phone. A page is at most 76 rem wide.

## The parts

- **Menu.** An icon and one or two words. Where you are has a filled background. The pages of an open part sit below it, on a thin line. The person is at the bottom.
- **Buttons.** One main button for each page or dialog. The others are plain. Quiet ones are for what few people need. A button says what happens: "Connect HubSpot", never "OK".
- **Number card.** Title, number, one label that judges it ("Below usual"), then what it was before. The trend line sits at the bottom, over the full width.
- **Labels.** A short word on a tint, with a dot or a sign.
- **Tables.** Names on the left, numbers on the right. Rows light up under the pointer. A bar shows the first number, and a table that is too wide scrolls inside its card.
- **Charts.** One color for one series, wide columns, thin quiet lines behind them. A gray dashed line is the usual level. Every value is also in the table below. Never two scales in one chart.
- **Dialogs.** Title, a short form, and the buttons at the bottom right. One question for each step.
- **Tools you connect.** A card for each, with a sign for its kind, its state and one button. Connected ones come first.

## Every page has four more looks

- **Loading:** gray shapes where the content will be. Never a spinner.
- **Empty:** an icon, what this page is for, and one button that gets you started.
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
| [Attio](https://mobbin.com/screens/070de66a-5dcc-4049-ae06-b0ff0babcdd4) | A light menu with small icons, thin lines, facts beside the story |
| [AirOps](https://mobbin.com/screens/b7160214-5dd5-4f6a-9ad6-b145f2009c84) | White cards on a quiet canvas, a row of numbers above the charts |
| [Bonsai](https://mobbin.com/screens/ff304a8b-1bbb-4dc7-86b8-1a6c53f7d868) | A home page with numbers first and what waits right after |
| [Featurebase](https://mobbin.com/screens/c2c26f4e-bb5f-4900-bea6-b435f3826979) | One wide chart, then lists with bars |
| [Customer.io](https://mobbin.com/screens/df76a25a-de13-43d0-938b-9769ec91ac14) | A long menu made easy by groups |
| [Quo](https://mobbin.com/screens/b90b19ca-b3fa-4e0b-8a1c-6742c177932d) and [Mintlify](https://mobbin.com/screens/e700ca68-4482-467d-abe8-c66cbbd663fa) | Connected tools first, the others as small cards |
| [Mailchimp](https://mobbin.com/screens/0fb70a90-41f3-4f73-8a4f-b4556eda584a) and [Databricks](https://mobbin.com/screens/aa492969-5d18-4e8b-be6a-16251a024465) | Questions to start from, right beside the box |
| [Clay](https://mobbin.com/screens/d2e3fb23-922d-4b6a-9d65-fd9abf5570c6) | A calm sign-in beside one strong picture |
