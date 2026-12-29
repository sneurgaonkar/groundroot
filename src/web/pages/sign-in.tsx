import { call } from "../api.ts";
import { Field, Form, PasswordField } from "../form.tsx";
import { PageHead } from "../parts.tsx";
import { useSession } from "../session.tsx";

export function SignIn() {
  const { refresh, say } = useSession();
  return (
    <>
      <PageHead title="Sign in" />
      <Form
        submit="Sign in"
        busyLabel="Signing in…"
        onSubmit={async (read) => {
          await call("signIn", { body: { email: read("email"), password: read("password") } });
          say("");
          await refresh(); // The router then goes back to the page you wanted.
        }}
      >
        <Field name="email" label="Email" type="email" autoComplete="username" />
        <PasswordField name="password" label="Password" />
      </Form>
      <p className="hint">Forgot your password? Ask an owner of this workspace for a reset link. An owner makes one on the People page.</p>
    </>
  );
}
