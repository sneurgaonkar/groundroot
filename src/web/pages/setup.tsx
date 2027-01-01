import { useState } from "react";
import { Link } from "react-router";
import { call } from "../api.ts";
import { browserZone, MONTHS, zoneChoices } from "../choices.ts";
import { Field, Form, PasswordField, SelectField } from "../form.tsx";
import { clock } from "../format.ts";
import { PageHead } from "../parts.tsx";
import { useSession } from "../session.tsx";

export default function Setup() {
  const { refresh } = useSession();
  const [zone, setZone] = useState(browserZone);
  return (
    <>
      <PageHead title="Set up Groundroot" lead="This takes about two minutes. You'll be the first owner, and you can invite others afterwards." />
      <Form
        submit="Create the workspace"
        busyLabel="Creating the workspace…"
        onSubmit={async (read) => {
          await call("setup", {
            body: {
              setupCode: read("setupCode"), name: read("name"), email: read("email"), password: read("password"),
              workspaceName: read("workspaceName"), timeZone: read("timeZone"), fiscalYearStartMonth: Number(read("fiscalYearStartMonth")),
            },
          });
          await refresh(); // The router then opens the welcome page.
        }}
      >
        <Field name="setupCode" label="Setup code" autoComplete="off" autoCapitalize="none" spellCheck={false} hint="The code you made up when you installed Groundroot. It works once." />
        <fieldset className="group">
          <legend>You</legend>
          <Field name="name" label="Your name" autoComplete="name" />
          <Field name="email" label="Email" type="email" autoComplete="username" hint="You'll sign in with it. Groundroot won't send you marketing." />
          <PasswordField name="password" label="Password" isNew hint="At least 12 characters. A few random words work well." />
        </fieldset>
        <fieldset className="group">
          <legend>Your company</legend>
          <Field name="workspaceName" label="Company name" autoComplete="organization" />
          <SelectField name="timeZone" label="Time zone" groups={zoneChoices(zone)} value={zone} onChange={setZone} hint={`It's ${clock(new Date().toISOString(), zone)} there now. Change it if that isn't right: days, weeks and schedules follow it.`} />
          <SelectField name="fiscalYearStartMonth" label="Your fiscal year starts in" options={MONTHS} value="1" />
        </fieldset>
      </Form>
      <p className="hint">Moving from another Groundroot? <Link to="/restore">Restore from a backup</Link></p>
    </>
  );
}
