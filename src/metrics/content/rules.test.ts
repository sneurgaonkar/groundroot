import { describe, expect, test } from "vitest";
import { decide, wordsOf, type Article, type Setting } from "./rules.ts";

const setting: Setting = { to: "2026-12-27", whole: true, hasViews: true, knowsAll: true, trend: 1 };
const article = (more: Partial<Article> = {}): Article => ({
  url: "https://quillmere.example/a", path: "/a", title: "A", publishedOn: "2025-01-10", changedOn: null, knownSince: "2025-01-10", linksIn: 3,
  clicks: [100, 100], views: [3_000, 3_000], least: more.clicks ?? [100, 100], unseen: [0, 0], place: 5, visits: null,
  main: { query: "shift plan", views: 2_500, place: 5, part: 0.8 }, rival: null, ...more,
});
const nobody = { clicks: [0, 0] as [number, number], views: [10, 10] as [number, number], main: null, place: 60 };
const action = (more: Partial<Article>, rules: Partial<Setting> = {}) => decide(article(more), { ...setting, ...rules }).action;

describe("each rule, and the first one that fits", () => {
  test.each<[string, string, Partial<Article>, Partial<Setting>?]>([
    ["keep", "does well", {}],
    ["keep", "is 89 days old, even with no clicks", { ...nobody, publishedOn: "2026-09-29" }],
    ["redirect", "is 90 days old, with no clicks and links", { ...nobody, publishedOn: "2026-09-28" }],
    ["redirect", "has no clicks, and nobody knows about links", { ...nobody, linksIn: null }],
    ["remove", "has no clicks and no links", { ...nobody, linksIn: 0 }],
    ["keep", "has no clicks from Google and visits from elsewhere", { ...nobody, linksIn: 0, visits: 30 }],
    ["keep", "has no clicks, and has only been known for a month", { ...nobody, publishedOn: null, knownSince: "2026-11-20", linksIn: 0 }],
    ["keep", "could have been cut from a full week", { ...nobody, linksIn: 0, unseen: [2, 0] }],
    ["keep", "isn't among the searches that a ranking tool follows", { ...nobody, linksIn: 0 }, { knowsAll: false }],
    ["merge", "shares its search with a stronger page", { clicks: [20, 20], rival: { path: "/b", clicks: 90 } }],
    ["keep", "is the stronger one in clicks", { rival: { path: "/b", clicks: 90 } }],
    ["keep", "shares a search that brings little of what it is seen for", { clicks: [20, 20], rival: { path: "/b", clicks: 90 }, main: { query: "x", views: 400, place: 5, part: 0.4 } }],
    ["refresh", "lost 40%", { clicks: [60, 100] }],
    ["keep", "lost 25%", { clicks: [225, 300] }],
    ["keep", "lost 40% of very little, which happens by chance", { clicks: [12, 21] }],
    ["keep", "fell just as all the others did", { clicks: [60, 100] }, { trend: 0.6 }],
    ["keep", "lost 40% on paper, and the missing weeks could hold them", { clicks: [60, 100], least: [80, 100] }],
    ["keep", "lost 40%, and was changed 55 days ago", { clicks: [60, 100], changedOn: "2026-11-02" }],
    ["refresh", "lost 40%, and was changed 56 days ago", { clicks: [60, 100], changedOn: "2026-11-01" }],
    ["promote", "is at 10.5", { main: { query: "x", views: 100, place: 10.5, part: 1 } }],
    ["keep", "is at 20.5", { main: { query: "x", views: 100, place: 20.5, part: 1 } }],
    ["keep", "is at 12, and hardly seen", { main: { query: "x", views: 99, place: 12, part: 1 } }],
    ["keep", "has half a year missing", { clicks: [0, 100] }, { whole: false }],
  ])("%s: it %s", (expected, _why, more, rules) => expect(action(more, rules)).toBe(expected));
});

test("every number in a reason is one of its facts", () => {
  for (const more of [{}, { clicks: [60, 100] }, { clicks: [20, 20], rival: { path: "/b", clicks: 90 } }, nobody, { ...nobody, linksIn: 0 }, { main: { query: "rota 24", views: 130, place: 12.34, part: 1 } }, { clicks: [1, 0] }] as Partial<Article>[]) {
    const verdict = decide(article(more), setting);
    // "12 weeks" and "24 weeks" are how the report counts, and never change.
    expect(verdict.text.replace(/\{\{f\d\}\}/g, "").replace(/(?:12|24) weeks/g, "")).not.toMatch(/\d/);
    expect(wordsOf(verdict)).not.toMatch(/[{}]/);
  }
  expect(wordsOf(decide(article({ clicks: [60, 100] }), setting))).toBe("Clicks from Google fell from 100 to 60 in 12 weeks. It was last changed on Jan 10, 2025. Bring it up to date.");
});
