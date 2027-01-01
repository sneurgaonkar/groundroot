// The two things a screen does with the server: load something, or do something.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Returns } from "../core/contract.ts";
import { ApiFailure, call, type Input, type Key } from "./api.ts";

/** Anything unexpected still becomes words, never a frozen page. */
export const asFailure = (error: unknown): ApiFailure =>
  error instanceof ApiFailure ? error : new ApiFailure("page_error", "Something went wrong on this page.", "Reload the page and try again.");

export type Loaded<T> = { data: T | null; failure: ApiFailure | null; busy: boolean; reload: () => Promise<void> };

/**
 * `data` stays while it reloads, and stays next to `failure` if that reload
 * fails. It also reloads whenever `again` changes. Without `on` it asks nothing,
 * for what this person may not see.
 */
export function useLoad<K extends Key>(key: K, input?: Omit<Input<K>, "signal">, again?: string, on = true): Loaded<Returns<K>> {
  const [state, setState] = useState<{ data: Returns<K> | null; failure: ApiFailure | null; busy: boolean }>({ data: null, failure: null, busy: on });
  const current = useRef<AbortController>(null);
  const asked = JSON.stringify(input ?? {});

  const reload = useCallback(async () => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setState((old) => ({ ...old, busy: true }));
    try {
      const data = await (call as (key: K, input: unknown) => Promise<Returns<K>>)(key, { ...JSON.parse(asked), signal: controller.signal });
      if (!controller.signal.aborted) setState({ data, failure: null, busy: false });
    } catch (error) {
      if (!controller.signal.aborted) setState((old) => ({ ...old, failure: asFailure(error), busy: false }));
    }
  }, [key, asked]);

  useEffect(() => {
    if (on) void reload();
    return () => current.current?.abort();
  }, [reload, again, on]);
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
