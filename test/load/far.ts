// A database that is some milliseconds away, as on Cloudflare. On one computer
// a trip takes no time, which hides every question that waits for another.
const TRAVELS = new Set<PropertyKey>(["first", "run", "all", "raw"]);

/** The same database. Each trip takes `ms` longer, and `seen` is told about it. */
export function far(db: D1Database, ms: number, seen: (trip: { leaves: true } | { back: true }) => void = () => {}): D1Database {
  const real = new WeakMap<object, D1PreparedStatement>();
  const travel = async <T>(go: () => Promise<T>): Promise<T> => {
    seen({ leaves: true });
    try {
      await new Promise((done) => setTimeout(done, ms));
      return await go();
    } finally {
      seen({ back: true });
    }
  };
  const statement = (one: D1PreparedStatement): D1PreparedStatement => {
    const shown = new Proxy(one, {
      get: (_, name) => {
        if (name === "bind") return (...values: unknown[]) => statement(one.bind(...values));
        const value = Reflect.get(one, name) as unknown;
        if (typeof value !== "function") return value;
        const call = async (args: unknown[]) => (value as (...args: unknown[]) => unknown).apply(one, args);
        return TRAVELS.has(name) ? (...args: unknown[]) => travel(() => call(args)) : (...args: unknown[]) => (value as (...args: unknown[]) => unknown).apply(one, args);
      },
    });
    real.set(shown, one);
    return shown;
  };
  return new Proxy(db, {
    get: (_, name) => {
      if (name === "prepare") return (sql: string) => statement(db.prepare(sql));
      if (name === "batch") return (list: D1PreparedStatement[]) => travel(() => db.batch(list.map((one) => real.get(one) ?? one)));
      const value = Reflect.get(db, name) as unknown;
      return typeof value === "function" ? value.bind(db) : value;
    },
  });
}
