import { describe, expect, test } from "vitest";
import { tablesUsed } from "./tables-used.ts";

const found = (sql: string) => { const tables = tablesUsed(sql); return tables && [...tables].sort(); };

describe("the tables in a statement", () => {
  test.each<[string, string[]]>([
    ["select 1", []],
    ["SELECT * FROM deals;", ["deals"]],
    ['select "id", "name" from "companies" where "companies"."name" = ?', ["companies"]],
    ["select * from deals d, main.sources s where d.source_id = s.id", ["deals", "sources"]],
    ["select * from deals d join sources s on s.id = d.source_id, people p where 1", ["deals", "people", "sources"]],
    ["select * from (deals d left join sources s on (s.id = d.x and s.y in (1, 2))) , people", ["deals", "people", "sources"]],
    ["select * from (select id, name from calls) c, `user`", ["calls", "user"]],
    ["select (select count(*) from leads), a, b from [deals] order by 1, 2", ["deals", "leads"]],
    ["with a as (select * from calls), b(x, y) as materialized (select id, 1 from a) select * from a, b, facts", ["calls", "facts"]],
    ["with recursive n(i) as (select 1 union all select i + 1 from n where i < 5) select * from n", []],
    ["insert into quotes (id, text) select value ->> 0, value ->> 1 from json_each(?1) where true on conflict (id) do update set text = excluded.text", ["quotes"]],
    ["insert or ignore into jobs select id from sources", ["jobs", "sources"]],
    ["update or replace jobs set a = (select max(x) from alerts), b = 1 where id in (select id from calls) returning id, name", ["alerts", "calls", "jobs"]],
    ["update quotes set call_id = d.call from (select 1 as call) d where quotes.id = d.call", ["quotes"]],
    ["delete from utterances where call_id in people", ["people", "utterances"]],
    ["select 'from secrets', \"from\" from deals -- , people\n /* join user */ where a is not distinct from b", ["deals"]],
    ["select 1 from deals where exists (select 1 from outputs o where o.id = 'it''s') union select 1 from leads", ["deals", "leads", "outputs"]],
    ["replace into jobs (id) values (?), (?)", ["jobs"]],
    ["select replace(name, 'a', 'b'), row_number() over (partition by x order by y) from people limit 5, 10", ["people"]],
    // A name counts as the statement's own only where it certainly is.
    ["select * from user, (with user as (select 1) select * from user) x", ["user"]],
    ["select sum(id) over user from user window user as (order by id)", ["user"]],
  ])("%s", (sql, tables) => expect(found(sql)).toEqual(tables));

  test("what it can't read for sure is null, never an empty list", () => {
    for (const sql of [
      "", "  ", "-- nothing", "pragma table_info(user)", "create table x (id)", "drop table user", "attach 'x' as y", "explain select * from user", "vacuum",
      "select * from user; delete from user", "select * from other.user", "select * from pragma_table_info('user')", "select * from sqlite_dbpage('x')", "select 'open from user", "select * from \"user", "select /* from user",
      "select * from", "select * from ?1", "select * from 'user'", "select (1 from user", "select 1) from user", "select * from user as u join", "values (1)", "select # from user", "select :name from user",
    ]) expect(tablesUsed(sql), sql).toBeNull();
  });
});
