// One made-up draft with ten problems in it, for the test and the eval of the
// quality check. Code finds the first seven alone. The last three need a reader.
type Planted = { pass: "filler" | "machine" | "buyer" | "stop"; words: string; what: string; by: "code" | "ai" };

export const PLANTED_DRAFT = `## Opening

In today's fast-paced world, clinics need better schedules. In order to plan a week, a manager writes to everyone.

## How it works

Staff get their shifts by text message. It's not just a schedule, it's a promise to your team. Quillmere Shifts gives you a seamless start.

Every open shift goes out to the whole team. The whole team hears about each shift that is open. It makes everything easier for everyone.

## What to expect

Clinics cut overtime by 31% with us. Due to the fact that a week has seven days, plan ahead. Under state overtime laws, you must pay each extra hour. You can move your old schedule over whenever you like.`;

export const PLANTED_PROBLEMS: readonly Planted[] = [
  { pass: "filler", words: "In order to plan a week", what: "more words than needed", by: "code" },
  { pass: "filler", words: "Due to the fact that a week has seven days", what: "more words than needed", by: "code" },
  { pass: "machine", words: "In today's fast-paced world", what: "an opening that fits every text", by: "code" },
  { pass: "machine", words: "It's not just a schedule, it's a promise to your team.", what: "not just this, but that", by: "code" },
  { pass: "machine", words: "a seamless start", what: "a word that praises and shows nothing", by: "code" },
  { pass: "stop", words: "Clinics cut overtime by 31% with us.", what: "a number with no approved source", by: "code" },
  { pass: "stop", words: "Under state overtime laws, you must pay each extra hour.", what: "a legal topic", by: "code" },
  { pass: "filler", words: "The whole team hears about each shift that is open.", what: "says the sentence before it again", by: "ai" },
  { pass: "buyer", words: "It makes everything easier for everyone.", what: "promises something and doesn't say how", by: "ai" },
  { pass: "buyer", words: "You can move your old schedule over whenever you like.", what: "leaves open who does the moving", by: "ai" },
];
