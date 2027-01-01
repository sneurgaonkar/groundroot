// `npm run dev`: builds the screens, rebuilds them on every change, and runs
// the whole app on this computer at one address. Nothing leaves the computer.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Says what to do first, or null if everything is ready. */
export function whatIsMissing(root) {
  if (!existsSync(join(root, "node_modules"))) return "The packages aren't installed yet. Run `npm ci`, then `npm run setup`.";
  if (!existsSync(join(root, ".dev.vars"))) return "Groundroot isn't set up on this computer yet. Run `npm run setup`, then `npm run dev` again.";
  return null;
}

/** Runs programs side by side. When one stops, or you press Ctrl+C, all of them stop. */
export function runTogether(commands, { cwd, signals = process } = {}) {
  return new Promise((done) => {
    let code = null;
    const running = new Set();
    const stop = (reason) => {
      code ??= reason;
      for (const child of running) child.kill("SIGTERM");
    };
    const onSignal = () => stop(0);
    for (const signal of ["SIGINT", "SIGTERM"]) signals.on(signal, onSignal);
    const ended = (child, result) => {
      running.delete(child);
      stop(result);
      if (running.size > 0) return;
      for (const signal of ["SIGINT", "SIGTERM"]) signals.off(signal, onSignal);
      done(code);
    };
    for (const { args, quiet } of commands) {
      const child = spawn(process.execPath, args, { cwd, stdio: ["inherit", quiet ? "ignore" : "inherit", "inherit"] });
      running.add(child);
      // "error" means that it never started, and then "exit" doesn't come.
      child.once("error", (error) => { console.error(error.message); ended(child, 1); });
      child.once("exit", (exitCode) => ended(child, exitCode ?? 1));
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const missing = whatIsMissing(root);
  if (missing) {
    console.error(missing);
    process.exitCode = 1;
  } else {
    const vite = join(root, "node_modules/vite/bin/vite.js");
    // The app needs the built screens before it starts.
    const built = await runTogether([{ args: [vite, "build", "--logLevel", "warn"] }], { cwd: root });
    process.exitCode = built || await runTogether([
      { args: [vite, "build", "--watch", "--logLevel", "warn"], quiet: true },
      // Extra words, such as --port 9000, go to the app.
      { args: [join(root, "node_modules/wrangler/bin/wrangler.js"), "dev", "--local", ...process.argv.slice(2)] },
    ], { cwd: root });
  }
}
