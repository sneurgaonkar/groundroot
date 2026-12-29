import { useState } from "react";
import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { call, checkFields } from "../api.ts";
import { Field, Form } from "../form.tsx";
import { number, words } from "../format.ts";
import { Button, ErrorNote, PageHead } from "../parts.tsx";
import { useSession } from "../session.tsx";
import { useAction } from "../use.ts";

export default function Restore() {
  const [done, setDone] = useState<Returns<"restore"> | null>(null);
  if (done) return <Restored counts={done.counts} />;
  return (
    <>
      <PageHead title="Restore from a backup" lead="This fills your new, empty Groundroot with everything in a backup file, including the people and their passwords." />
      <Form
        submit="Restore"
        busyLabel="Restoring. Keep this page open…"
        onSubmit={async (read, form) => {
          const setupCode = read("setupCode").trim();
          const file = form.querySelector<HTMLInputElement>("input[type=file]")?.files?.[0];
          const problems: Record<string, string> = {};
          // Browsers refuse to send other characters in a header.
          if (!/^[\x20-\x7e]{1,200}$/.test(setupCode)) problems.setupCode = setupCode ? "Check the code. It can only have plain letters, digits and signs." : "Enter the setup code.";
          if (!file || file.size === 0) problems.file = file ? "This file is empty. Choose another one." : "Choose a backup file.";
          if (!file || Object.keys(problems).length > 0) throw checkFields(problems);
          setDone(await call("restore", { file, headers: { "x-setup-code": setupCode } }));
        }}
      >
        <Field name="setupCode" label="Setup code" autoComplete="off" autoCapitalize="none" spellCheck={false} hint="The code you made up when you installed this copy." />
        <Field name="file" label="Backup file" type="file" hint="The file you downloaded from Settings, under Backups. It opens only if this copy has the same encryption password (ENCRYPTION_SECRET) as the old one." />
      </Form>
      <p className="hint">Starting fresh? <Link to="/setup">Go back to setup</Link></p>
    </>
  );
}

function Restored({ counts }: { counts: Record<string, number> }) {
  const { refresh } = useSession();
  const { busy, failure, run } = useAction();
  const filled = Object.entries(counts).filter(([, rows]) => rows > 0);
  return (
    <>
      <PageHead title="Your backup is restored" lead="Compare these counts with your old Groundroot if you still have it. Then sign in with your old email and password." />
      <table className="table">
        <caption className="hidden">What was restored</caption>
        <thead><tr><th scope="col">What</th><th scope="col" className="num">Rows</th></tr></thead>
        <tbody>{filled.map(([table, rows]) => <tr key={table}><td>{words(table)}</td><td className="num">{number(rows)}</td></tr>)}</tbody>
      </table>
      {failure && <ErrorNote failure={failure} />}
      <div className="actions"><Button kind="main" busy={busy} busyLabel="Opening…" onClick={() => void run(refresh)}>Go to sign in</Button></div>
    </>
  );
}
