// How large each table is on disk with its indexes, for docs/load-test.md.
// D1 allows 10 GB for one database.
import { DatabaseSync } from "node:sqlite";

export function measureSize(files: { main: string; search: string }): string {
  return Object.entries(files).map(([name, file]) => {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const rows = db.prepare(`SELECT coalesce(m.tbl_name, s.name) AS name, sum(s.pgsize) / 1e6 AS mb FROM dbstat s LEFT JOIN sqlite_master m ON m.name = s.name GROUP BY 1 ORDER BY 2 DESC`).all() as { name: string; mb: number }[];
      const total = rows.reduce((sum, { mb }) => sum + mb, 0);
      return `Size of the ${name} database: ${total.toFixed(0)} MB. ${rows.slice(0, 14).map((row) => `${row.name} ${row.mb.toFixed(1)} MB`).join(", ")}.`;
    } finally {
      db.close();
    }
  }).join("\n");
}
