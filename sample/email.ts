// What came of the sample company's emails: a tip every Tuesday, and the
// newsletter every fourth Thursday. One tip in the last four weeks did much
// worse than the others, and nothing but its words was different.
type Measure = (day: number, source: string, metric: string, dimensions: Record<string, string>, value: number, zeros: true) => void;

/** One for each week. */
const TIPS = [
  "Plan around school holidays", "Who covers the front desk", "Two sites, one plan", "Swap a shift without a phone call", "Breaks that people really take", "New hires in week one",
  "When two people call in sick", "Nights without burnout", "Plan the week in ten minutes", "Part-time and fair", "What to do with open shifts", "On call without surprises",
  "Flu season is coming", "Fewer last-minute changes", "Ask before you assign", "A plan nurses can read", "Weekends in turn", "How far ahead to plan",
  "Overtime you can see coming", "Cover a long absence", "Train while you staff", "One calendar for everyone", "Holiday wishes, sorted", "Short weeks, full shifts",
  "A word about our new logo", "Start the year with a plan",
];
/** The tip about the logo, in week 25. */
export const WEAK_TIP = `Shift tips: ${TIPS[24]}`;
export const NEWSLETTER = "Monthly newsletter";

/** Up or down by a few percent, and the same each time. */
const around = (value: number, week: number, n: number) => Math.round(value * (1 + ((((week * 7 + n * 5) % 11) - 5) / 100)));

export function addEmails(weeks: number, monday: (week: number) => number, measure: Measure): void {
  const send = (day: number, campaign: string, week: number, { sent, clickRate, replies }: { sent: number; clickRate: number; replies: number }) => {
    const bounced = around(sent * 0.014, week, 1), delivered = sent - bounced;
    const counts = { sent, delivered, bounced, clicks: around(delivered * clickRate, week, 2), replies: replies + (week % 3), unsubscribes: around(delivered * 0.002, week, 3), complaints: week % 4 === 0 ? 1 : 0, opens: around(delivered * 0.43, week, 4) };
    for (const [what, value] of Object.entries(counts)) measure(day, "mailchimp", `email_${what}`, { campaign }, value, true);
  };
  for (let week = 1; week <= weeks; week++) {
    const name = `Shift tips: ${TIPS[(week - 1) % TIPS.length]}`;
    send(monday(week) + 1, name, week, { sent: 4_100 + week * 22, clickRate: name === WEAK_TIP ? 0.011 : 0.031, replies: 3 });
    if (week % 4 === 2) send(monday(week) + 3, NEWSLETTER, week, { sent: 3_300 + week * 15, clickRate: 0.038, replies: 5 });
  }
}
