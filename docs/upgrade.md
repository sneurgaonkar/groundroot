# Upgrade Groundroot

You choose when to upgrade. Nothing updates by itself.

## Get a new version

**If you installed with the command,** run the same line again. It fetches the newest release and keeps your data, keys and addresses:

```sh
curl -fsSL https://raw.githubusercontent.com/sneurgaonkar/groundroot/main/install.sh | bash
```

The page [what's new](../CHANGELOG.md) says what changed. "What happens when you merge" below is then what happens when you run it.

**If you installed with the Deploy button:**

1. Once a week, your copy on GitHub looks for a newer release. To look now, open **Actions, Update Groundroot, Run workflow**.
2. If there is one, you get a pull request named "Update Groundroot to v...". If GitHub doesn't allow that, you get an issue with a link instead. [Install](install.md) says which setting to change.
3. Read the notes in it. They say what's new and whether you need to do anything.
4. Press **Merge**. Cloudflare then builds and deploys it, usually within ten minutes.

GitHub pauses weekly jobs in a repo that has seen no activity for a long time. If you haven't heard of an update in months, press **Run workflow**.

## What happens when you merge

1. The build writes down a restore point for your main database. You'll find it in the build log.
2. It updates your databases. Updates add things. They don't remove anything the version before still uses.
3. It puts the new version live and checks its health three times.
4. If it isn't healthy, it puts the version before back and the build turns red. **Your data stays as it is.** The build log says what went wrong.

If a database update fails, the new version never goes live and the old one keeps running.

## What an update keeps and what it replaces

- **Kept:** your data, passwords and keys, your names, IDs and variables in `wrangler.jsonc`, and files you added yourself.
- **Replaced:** Groundroot's own files, even if you changed them. The pull request lists each one you changed, so you can save your version first.
- **Not updated:** files in `.github/workflows`. GitHub doesn't let an automatic job change those. The pull request names the ones that differ. The app works without them.

## Go back to an earlier version

In Cloudflare, open your Worker, then **Deployments**, and choose **Rollback** on the version before. This brings back the code only, not the data. It works for the version just before the current one. We don't promise it for older ones.

**If you added Playbook facts** (a feature, a buyer's question or a message rule) and go back to a version without the Playbook: your data stays, and Numbers and the nightly work go on, but the Brain page can't open until you are on the newer version again. That older version also doesn't know what "internal" means, so its Ask, drafts and assistant could use internal facts. If you have any, switch off the AI and the assistant in Settings before you go back. From this version on, the Brain leaves out kinds of facts it doesn't know instead.

**If you copy what was written in your CRM** and go back to a version without that: the texts stay stored, nothing searches them, and they aren't deleted by themselves until you are on the newer version again. Forgetting a person takes their name out of them. To delete them all, untick those kinds of activity under Connections before you go back.

**If you copy to your BigQuery** and go back to a version without that: the tables there stay as they are. Nothing updates or deletes them, and forgetting a person doesn't reach them, until you are on the newer version again. Before you go back, open Connections, press **Turn off the copy** and let Groundroot delete them.

To go back to older data, see [Restore](restore.md).
