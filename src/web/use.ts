// The two things a screen does with the server: load something, or do something.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Returns } from "../core/contract.ts";
import { ApiFailure, call, TAKEN_AWAY, type Input, type Key } from "./api.ts";
import { forgotten, justCame, keep, look, nameOf, onItsWay } from "./kept.ts";

/** Anything unexpected still becomes words, never a frozen page. */
export const asFailure = (error: unknown): ApiFailure =>
  error instanceof ApiFailure ? error : new ApiFailure("page_error", "Something went wrong on this page.", "Reload the page and try again.");

export type Loaded<T> = {
  data: T | null; failure: ApiFailure | null; busy: boolean;
  /** `data` still answers the question before this one. */
  other: boolean;
  reload: () => Promise<void>;
};
type State<T> = Omit<Loaded<T>, "reload">;

/**
 * What this tab loaded before is there at once and is asked for again quietly.
 * `data` stays while it reloads, and stays next to `failure` if that reload
 * fails, unless the server took the page away. It also reloads whenever `again`
 * changes. Without `on` it asks nothing, for what this person may not see.
 * `came` is the answer to this very question that came with the page, so it
 * isn't asked until someone picks something else or calls `reload`.
 */
export function useLoad<K extends Key>(key: K, input?: Omit<Input<K>, "signal">, again?: string, on = true, came: Returns<K> | null = null): Loaded<Returns<K>> {
  type T = Returns<K>;
  const asked = JSON.stringify(input ?? {});
  const name = nameOf(key, asked);
  const [state, setState] = useState<State<T>>(() => { const data = on ? (came ?? (look(name) as T | null)) : null; return { data, failure: null, busy: on && came === null, other: false }; });
  const current = useRef<AbortController>(null);
  /** The question that `state.data` answers. */
  const answers = useRef(name);
  /** The question that `came` answers. null once anything was asked here, which is newer. */
  const cameFor = useRef(came === null ? null : name);

  const ask = useCallback(async (opening: boolean) => {
    cameFor.current = null;
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const since = forgotten();
    const had = look(name) as T | null;
    if (had !== null) answers.current = name;
    if (opening && had !== null && justCame(name)) return setState({ data: had, failure: null, busy: false, other: false });
    setState((old) => {
      const data = had ?? old.data;
      return { data, failure: old.failure, busy: true, other: data !== null && answers.current !== name };
    });
    try {
      const early = opening ? (onItsWay(name) as Promise<T> | undefined) : undefined;
      const data = await (early ?? (call as (key: K, input: unknown) => Promise<T>)(key, { ...JSON.parse(asked), signal: controller.signal }));
      keep(key, name, data, since);
      if (controller.signal.aborted) return;
      answers.current = name;
      // Mostly nothing changed since the page was last open. Then nothing is drawn again either.
      setState((old) => ({ data: old.data !== null && JSON.stringify(old.data) === JSON.stringify(data) ? old.data : data, failure: null, busy: false, other: false }));
    } catch (error) {
      if (controller.signal.aborted) return;
      const failure = asFailure(error);
      setState((old) => ({ ...old, ...(TAKEN_AWAY.has(failure.code) && { data: null, other: false }), failure, busy: false }));
    }
  }, [key, asked, name]);
  const reload = useCallback(() => ask(false), [ask]);

  const before = useRef(again);
  useEffect(() => {
    if (on && came !== null && cameFor.current === name) setState((old) => (old.data === came ? old : { ...old, data: came }));
    else if (on) void ask(before.current === again);
    before.current = again;
    return () => current.current?.abort();
  }, [ask, again, on, came, name]);
  return { ...state, reload };
}

/** For a button or a form: `run` answers true if it worked, and otherwise keeps the reason. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const running = useRef(false);
  const run = useCallback(async (work: () => Promise<unknown>): Promise<boolean> => {
    if (running.current) return false; // A double click asks once.
    running.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await work();
      return true;
    } catch (error) {
      setFailure(asFailure(error));
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  return { busy, failure, run };
}
