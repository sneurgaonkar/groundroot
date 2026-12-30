# Write a module

A module is one page of Groundroot: a folder with five files. The app finds the folder by itself, puts it in the menu and gives it an address. You never edit anything outside your folder.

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
| `title`, `description` | The title is in the menu. Both are on the page and in Settings |
| `release` | 1 shows on every new install. 2, 3 and 4 show once their data is there, or when an owner turns them on |
| `roles` | Who may open it: `owner`, `editor`, `reader` |
| `needs` | The data it can't work without: `companies`, `leads`, `deals`, `daily_metrics`, `calls`, `meetings`, `campaigns` or `facts`. Until that is there, the page says so and your code isn't called. Use `[]` if it needs nothing |
| `showsWith` | You can leave this out. For a page of release 2, 3 or 4 that works without any data: a new install shows it once one of these kinds of data is there. Until then an owner finds it in Settings, under Modules. Unlike `needs`, the page opens without them |
| `enabledByDefault` | `false` keeps it off until an owner turns it on in Settings. Use that for unfinished work |
| `order` | Its place in its part of the menu. Smaller comes first, and the first one is the page people land on |
| `menu` | You can leave this out. `"menu": { "group": "setup" }` puts the page under "Set up", for a page people visit to change how things work, and `"work"` puts it under "Do the work", for one they make something with. Without it, the group is `main`: the pages people read. `"note"` adds a few words under the title, 30 characters at most, when the title alone doesn't say what the page is |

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
- Don't return names, emails or call text unless the page needs them. If readers shouldn't see something, check `role`.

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
| "This page put together something we couldn't check" | `read` returned something that `output.ts` doesn't allow. Make the two match |
| The page needs the core to change | Stop and open an issue. Every module has the same shape, and we'd rather talk first |
