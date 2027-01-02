# Write a module

A module is one page of Groundroot: a folder with five files. The app finds the folder by itself, puts it in the menu, gives it an address, and tells the search box and Ask about it. You never edit anything outside your folder.

You need the app running on your computer first. [CONTRIBUTING.md](../CONTRIBUTING.md) shows how, without any account or key.

## 1. Copy the template

Copy the folder `src/modules/_template` and give the copy the name of your page. Use small letters, digits and `-`:

```sh
cp -r src/modules/_template src/modules/team-news
```

## 2. Name it

Open `module.json` in your new folder. Change `name` so that it is exactly the folder's name, then write a title and one sentence about it:

```json
{
  "name": "team-news",
  "title": "Team news",
  "description": "What the team is running this month.",
  "release": 1,
  "roles": ["owner", "editor", "reader"],
  "needs": ["campaigns"],
  "enabledByDefault": true,
  "order": 900
}
```

| Setting | What it does |
| --- | --- |
| `name` | The same as the folder. It becomes the address, `/m/team-news` |
| `title`, `description` | The title is in the menu. Both are on the page and in Settings. Search and Ask find the page by them, so say what it shows in the words people would use |
| `release` | 1 shows on every new install. 2, 3 and 4 show once their data is there, or when an owner turns them on |
| `roles` | Who may open it: `owner`, `editor`, `reader`. For anyone else the page doesn't exist: no menu, search or answer names it |
| `needs` | The data it can't work without: `companies`, `leads`, `deals`, `daily_metrics`, `search_rows`, `calls`, `meetings`, `signups`, `revenue_months`, `campaigns` or `facts`. Until that is there, the page says so and your code isn't called. Use `[]` if it needs nothing |
| `reads` | You can leave this out. Other data the page shows when there is some. Together with `needs`, it decides the page's "as of" and when it counts as late |
| `showsWith` | You can leave this out. For a page of release 2, 3 or 4 that works without any data: a new install shows it once one of these kinds of data is there. Until then an owner finds it in Settings, under Modules. Unlike `needs`, the page opens without them |
| `switchedWith` | You can leave this out. The name of the module that this page was a part of until now. Until someone switches yours, it is on or off as that one is |
| `enabledByDefault` | `false` keeps it off until an owner turns it on in Settings. Use that for unfinished work |
| `order` | Its place in its part of the menu. Smaller comes first, and the first one is the page people land on |
| `menu` | You can leave this out. `"menu": { "group": "setup" }` puts the page under "Set up", for a page people visit to change how things work, `"customers"` puts it under "Customers", and `"work"` puts it under "Marketing", for one they make something with. Without it, the group is `main`: the pages people read. `"note"` adds a few words that show when someone points at the title, and that a screen reader reads, 30 characters at most, when the title alone doesn't say what the page is |
| `actions` | You can leave this out. What people can start here from anywhere, in the box that opens with Command and K. `"actions": [{ "title": "Add a campaign", "words": "launch, plan", "min_role": "editor" }]` opens the page and presses the button that has this very name. If the button is called something else, name it with `button`, and use `null` to only open the page. `page` is the `name` of one of `pages`. If the button is in a part of the page that may be closed, name it with `section`: the page opens with `?section=` and that name. The buttons of a page itself are found without this |
| `pages` | You can leave this out. More pages in the same module: see [several pages](#several-pages) |

### Several pages

One module can have more than one page. The settings above are for its first page, at `/m/team-news`. List the others in `module.json`:

```text
"pages": [
  {
    "name": "events",
    "title": "Events",
    "section": "This month",
    "description": "Which events are coming up, and who is going.",
    "needs": ["campaigns"],
    "reads": ["meetings"]
  }
]
```

| Setting | What it does |
| --- | --- |
| `name` | The end of its address: `/m/team-news/events` |
| `title`, `section` | Its name in the menu, and the heading it stands under. The menu shows them while the module is open, in the order of the list |
| `description` | One sentence on what the page shows. Search and Ask find the page by it, so use the words people would |
| `needs`, `reads` | As above, for this page alone. Without `needs`, those of the module count |
| `min_role` | You can leave this out. `"editor"` closes the page to readers, `"owner"` to everyone but owners. To them it doesn't exist. Someone must also be in the module's `roles` |
| `only_if` | You can leave this out. `"sells_by_usage"` shows the page only while **We sell by use** is on in Settings. While it is off, the page doesn't exist for anyone |

`read` in `job.ts` gets the page's name as `page`, and so does your `Screen.tsx`. On the first page it is left out. If the pages have different shapes, make `output.ts` a `z.discriminatedUnion("page", [...])` and put the page's name in each body.

## 3. See it

Stop the app if it's running, then start it again so that it finds the new folder:

```sh
npm run dev
```

Open the address it prints and sign in. "Team news" is in the menu and lists the sample company's campaigns. If it says that it needs campaigns, load the sample company in Settings.

That is a complete module. The next steps make it yours.

## 4. Choose what it reads: `job.ts` and `output.ts`

`read` in `job.ts` fetches the rows. The tables are in `src/db/schema.ts`.

- Only read. Never write in `read`.
- Set a limit on every list. A workspace can have 50,000 contacts.
- Don't work out a metric, such as a rate or a total for a week. Those come from `src/metrics`, so that two pages never disagree.
- If the module has a page with a `min_role`, don't show or mention what is on it on the others. Nothing can check that for you.
- Don't return names, emails or call text unless the page needs them. If readers shouldn't see something, check `role`.

To do something by itself, such as every night, give it a time in `schedule`, a `run` function, and in `tables` every table that `run` reads or changes, by its name in the database: `tables: ["campaigns", "outputs"]`. Anything else is refused, and the job stops with the code `job_table_refused`. Tables that a shared function reads count too, so run the job in a test with some data. Making it safe to run twice is up to you.

`output.ts` describes the exact shape that `read` returns. The app checks every answer against it. Anything you didn't list is dropped, and anything in the wrong shape shows an error and never raw data. Send dates as text.

## 5. Draw it: `Screen.tsx`

Your page gets `body`, already checked, plus `asOf` and `sample`. Build it from the shared parts:

| From | Parts |
| --- | --- |
| `src/web/parts.tsx` | `Section`, `Rows`, `Empty`, `Tag`, `Button`, `Dialog`, `Confirm` |
| `src/web/form.tsx` | `Form` and its fields, with labels and errors tied together |
| `src/web/format.ts` | `day`, `when`, `number`, `dollars`. Times need the workspace's time zone, from `useSignedIn()` in `src/web/session.tsx` |

The page's title, loading shape, error message, "needs data" and "late" notes are done for you. You add the empty state: what the page is for, and one next step. Use plain words, never color alone, and ask before anything that is hard to undo.

## 6. Say what the AI should do: `recipe.md`

If the page uses AI, this is its instruction in plain words. The owner can edit it on screen. If it doesn't, say so in one line. The file must exist.

## 7. Test it

Add a file such as `src/modules/team-news/team-news.test.ts`. `src/modules/home/home.test.ts` is a good one to copy: it checks the page with no data and with some. Use made-up data only. Then run:

```sh
npm test
```

If something in your folder isn't right, the message names the file and what to change.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| `src/modules/team-news is missing ...` | Copy the named file from `src/modules/_template` |
| `"name" must be "team-news"` | Make `name` in `module.json` the same as the folder |
| The page isn't in the menu | Start the app again. Then look in Settings, under Modules: it may be off |
| "Something on it didn't pass our own check" | `read` returned something that `output.ts` doesn't allow. Make the two match |
| The page needs the core to change | Stop and open an issue. Every module has the same shape, and we'd rather talk first |
