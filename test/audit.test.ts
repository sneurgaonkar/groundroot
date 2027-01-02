import { expect, test } from "vitest";
import { API } from "../src/core/contract.ts";
import { ACTIONS } from "../src/web/actions.ts";
import { callsLogged } from "./logged/calls.ts";
import { voicesLogged } from "./logged/voices.ts";
import { reviewLogged } from "./logged/review.ts";
import { leadershipLogged } from "./logged/leadership.ts";
import { accountsLogged } from "./logged/accounts.ts";
import { followupsLogged } from "./logged/followups.ts";
import { writeLogged } from "./logged/write.ts";
import { campaignsLogged } from "./logged/campaigns.ts";
import { outreachLogged } from "./logged/outreach.ts";
import { eventsLogged } from "./logged/events.ts";
import { listsLogged } from "./logged/lists.ts";
import { answersLogged } from "./logged/answers.ts";
import { linksLogged } from "./logged/links.ts";
import { signalsLogged } from "./logged/signals.ts";
import { cleanupLogged } from "./logged/cleanup.ts";
import { copyOutLogged } from "./logged/copy-out.ts";
import { learnLogged } from "./logged/learn.ts";
import { automationsLogged } from "./logged/automations.ts";
import { assistantLogged } from "./logged/assistant.ts";
import { syncingLogged } from "./logged/syncing.ts";
import { reportsLogged } from "./logged/reports.ts";
import { opsLogged } from "./logged/ops.ts";
import { askLogged } from "./logged/ask.ts";

// The activity log must show every action the plan lists. So each route that
// changes something, or hands out a file, says here what it leaves in the log.
// A new route fails this test until someone decides. That the entry is really
// written is tested next to each route.
const LATER = { ...callsLogged, ...copyOutLogged, ...learnLogged, ...voicesLogged, ...reviewLogged, ...leadershipLogged, ...accountsLogged, ...followupsLogged, ...writeLogged, ...campaignsLogged, ...listsLogged, ...eventsLogged, ...outreachLogged, ...signalsLogged, ...answersLogged, ...linksLogged, ...cleanupLogged, ...automationsLogged, ...assistantLogged, ...reportsLogged, ...askLogged, ...opsLogged, ...syncingLogged };
const laterOnes = (logged: boolean) => Object.fromEntries(Object.entries(LATER).filter(([, what]) => Array.isArray(what) === logged));
const NOT_LOGGED = {
  ...(laterOnes(false) as Record<string, string>),
  startTwoStep: "changes nothing until it is confirmed",
  lookUpLink: "only reads, and has a code in its body",
  lookUpPerson: "only reads, and has an email in its body",
  sheetTabs: "only reads, and has the address of a sheet in its body",
  sheetColumns: "only reads, and has the address of a sheet in its body",
  previewImport: "only reads the files",
  suggestNames: "changes nothing. It reads one public page of a website that the tool lists",
};
const LOGGED: Record<string, string[]> = {
  addPageGroup: ["page_group.add"], editPageGroup: ["page_group.edit"], deletePageGroup: ["page_group.delete"], decidePageGroup: ["page_group.decide"],
  ...(laterOnes(true) as Record<string, string[]>),
  setup: ["setup"], signIn: ["sign_in"], signInCode: ["sign_in"], signOut: ["sign_out"], signOutEverywhere: ["sign_out_everywhere"], endSession: ["session.end"], endPersonSessions: ["person.sign_out"],
  confirmTwoStep: ["two_step.on"], newBackupCodes: ["two_step.codes"], turnOffTwoStep: ["two_step.off"], resetTwoStep: ["two_step.reset"],
  changePassword: ["password.change"], acceptLink: ["invite.accept", "password.reset"],
  invite: ["invite.create"], cancelInvite: ["invite.cancel"], resetLink: ["reset_link.create"], changeRole: ["role.change"], removePerson: ["person.remove"],
  settings: ["settings.change"], switchModule: ["module.switch"],
  startBackup: ["backup.start"], downloadBackup: ["backup.download"], restore: ["backup.restore"], confirmRestored: ["backup.restore_checked"],
  loadSample: ["sample.load"], removeSample: ["sample.remove"],
  connect: ["connection.connect"], choose: ["connection.choose"], saveChannels: ["connection.choose"], saveSignupRules: ["connection.choose"], saveTables: ["connection.choose"], saveSheet: ["connection.choose"], postNotice: ["connection.notice"],
  saveActivityKinds: ["connection.activity", "connection.activity_text"], syncNow: ["connection.sync"], reloadDays: ["connection.reload_days"], disconnect: ["connection.disconnect", "connection.delete"], sendTestNote: ["connection.test_note"],
  uploadFile: ["upload.file"], importFile: ["upload.import"],
  saveFact: ["fact.add", "fact.edit"], approveFact: ["fact.approve"], retireFact: ["fact.retire"], confirmFact: ["fact.review"], acceptChange: ["change.accept", "fact.add", "fact.edit", "fact.retire"], rejectChange: ["change.reject"], answerDecision: ["decision.choose", "decision.dismiss", "fact.review"],
  shareCalculator: ["price_calculator.share"], saveDocument: ["document.save"], importBrain: ["brain.import"], exportBrain: ["brain.export"],
  exportAudit: ["audit.export"], startExport: ["export.start"], downloadExport: ["export.download"], forgetPerson: ["person.forget"], deleteEverything: ["workspace.delete"],
};

test("every route that changes something or hands out a file says what it logs", () => {
  const must = Object.entries(API).filter(([, one]) => one.method !== "GET" || ("returns" in one && one.returns === "file")).map(([name]) => name);
  expect(must.filter((name) => !(name in LOGGED) && !(name in NOT_LOGGED))).toEqual([]);
  expect([...Object.keys(LOGGED), ...Object.keys(NOT_LOGGED)].filter((name) => !must.includes(name))).toEqual([]);
});

/** Nothing does these any more, but the log of an older install still holds them, so the page keeps its words. */
const PAST = ["platform_key.save", "connection.sign_in", "brain.website"];

test("every action in the code has plain words on the page, and every one listed here exists", () => {
  const files = import.meta.glob<string>(["../src/**/*.ts", "../sample/*.ts", "!../src/**/*.test.ts", "!../src/web/**"], { query: "?raw", import: "default", eager: true });
  const code = Object.values(files).join("\n");
  for (const action of [...Object.values(LOGGED).flat(), ...Object.keys(ACTIONS)].filter((name) => !PAST.includes(name))) expect(code, action).toContain(`"${action}"`);
  for (const action of PAST) expect([code.includes(`"${action}"`), action in ACTIONS], action).toEqual([false, true]);
  const used = [...code.matchAll(/\baction: "([a-z_.]+)"/g), ...code.matchAll(/\b(?:audit|note|done|checkBoth|requirePassword)\([^\n]*?"([a-z_]+\.[a-z_]+)"/g)].map((match) => match[1]!);
  expect(used.length).toBeGreaterThan(40);
  expect([...new Set(used)].filter((action) => !(action in ACTIONS))).toEqual([]);
});
