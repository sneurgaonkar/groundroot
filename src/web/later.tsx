// A page whose code is fetched when needed. React's own lazy() always shows the
// loading shape for at least 0.3 seconds, even for code that is already here.
import { use, type ComponentType } from "react";

export type Later<P> = {
  Page: ComponentType<P>;
  /** Starts fetching early. A failure shows when the page is drawn. */
  start: () => void;
};

export function later<P extends object>(load: () => Promise<{ default: ComponentType<P> }>): Later<P> {
  let ready: ComponentType<P> | undefined;
  let coming: Promise<ComponentType<P>> | undefined;
  const fetchOnce = () => (coming ??= load().then((module) => (ready = module.default)));
  return {
    Page: function Page(props: P) {
      const Loaded = ready ?? use(fetchOnce());
      return <Loaded {...props} />;
    },
    start: () => void fetchOnce().catch(() => undefined),
  };
}
