// What an AI assistant can and can't read, in the same words wherever someone decides about it.
export const CanRead = () => (
  <div className="stack">
    <div>
      <h3>It can read</h3>
      <ul className="access">
        <li>Every number on the Numbers page, for any time, whole or split by channel or campaign</li>
        <li>Approved facts from the Brain</li>
        <li>What customers said. Readers get only the quotes that they may see here</li>
        <li>A company with its newest deals, last call and next meeting</li>
        <li>Reports, and campaigns with their results</li>
        <li>Logged changes, changes on watched pages that someone shared, and the newest weekly review that someone approved</li>
        <li>Briefs for meetings, if your role may open them here</li>
      </ul>
    </div>
    <div>
      <h3>It can't</h3>
      <ul className="access">
        <li>Change, send or delete anything</li>
        <li>See drafts, internal facts, follow-ups, whole transcripts, contact details, settings, people or the activity log</li>
        <li>See more than your role lets you see. If your role changes, so does what it can read</li>
      </ul>
    </div>
  </div>
);
