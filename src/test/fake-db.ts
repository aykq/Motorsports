import { SQL, getTableColumns, getTableName } from "drizzle-orm";
import { PgDialect, getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import * as schema from "@/db/schema";

type Row = Record<string, unknown>;

const dialect = new PgDialect();
const store = new Map<string, Row[]>();
const failing = new Set<string>();
let nextId = 0;

function rowsOf(table: PgTable): Row[] {
  const name = getTableName(table);
  if (failing.has(name)) throw new Error(`fake db failure: ${name}`);
  let rows = store.get(name);
  if (!rows) store.set(name, (rows = []));
  return rows;
}

function propertyByColumn(table: PgTable): Map<string, string> {
  return new Map(Object.entries(getTableColumns(table)).map(([prop, col]) => [col.name, prop]));
}

// Understands the and-combined =, >, <, in conditions the application uses; anything else throws.
function matcher(table: PgTable, where: SQL | undefined): (row: Row) => boolean {
  if (!where) return () => true;
  const { sql, params } = dialect.sqlToQuery(where);
  if (/ or | not /i.test(sql)) throw new Error(`fake db cannot evaluate: ${sql}`);
  const props = propertyByColumn(table);
  const conditions = [...sql.matchAll(/"[^"]+"\."([^"]+)" (=|>|<|in) (\(?\$\d+(?:, \$\d+)*\)?)/g)];
  if (!conditions.length) throw new Error(`fake db cannot evaluate: ${sql}`);
  const comparable = (v: unknown) => (v instanceof Date ? v.getTime() : typeof v === "string" && /^\d{4}-\d\d-\d\d[ T]/.test(v) ? Date.parse(v) : v);
  return (row) =>
    conditions.every(([, column, op, refs]) => {
      const values = [...refs.matchAll(/\$(\d+)/g)].map((m) => comparable(params[Number(m[1]) - 1]));
      const actual = comparable(row[props.get(column)!]);
      if (op === "in") return values.includes(actual);
      if (op === "=") return actual === values[0];
      if (actual == null) return false;
      return op === ">" ? (actual as number) > (values[0] as number) : (actual as number) < (values[0] as number);
    });
}

function uniqueKeys(table: PgTable): string[][] {
  const config = getTableConfig(table);
  const props = propertyByColumn(table);
  return [
    ...config.indexes.filter((i) => i.config.unique).map((i) => i.config.columns.map((c) => props.get((c as { name: string }).name)!)),
    ...config.columns.filter((c) => c.isUnique).map((c) => [props.get(c.name)!]),
  ];
}

function withDefaults(table: PgTable, values: Row): Row {
  const row: Row = { ...values };
  for (const [prop, col] of Object.entries(getTableColumns(table))) {
    if (row[prop] !== undefined) continue;
    if (prop === "id") row[prop] = `id-${++nextId}`;
    else if (col.hasDefault && col.dataType === "date") row[prop] = new Date();
  }
  return row;
}

function insert(table: PgTable) {
  return {
    values(input: Row | Row[]) {
      if (Array.isArray(input) && !input.length) throw new Error("values() must be called with at least one value");
      let conflict: "error" | "ignore" | Row = "error";
      const run = () => {
        const rows = rowsOf(table);
        const written: Row[] = [];
        for (const value of Array.isArray(input) ? input : [input]) {
          const row = withDefaults(table, structuredClone(value));
          const existing = rows.find((r) => uniqueKeys(table).some((key) => key.every((k) => r[k] === row[k])));
          if (!existing) {
            rows.push(row);
            written.push(row);
          } else if (conflict === "error") {
            throw new Error(`fake db unique violation: ${getTableName(table)}`);
          } else if (conflict !== "ignore") {
            for (const [prop, next] of Object.entries(conflict)) {
              if (!(next instanceof SQL)) existing[prop] = next;
              else if (dialect.sqlToQuery(next).sql === "now()") existing[prop] = new Date();
              else existing[prop] = row[prop];
            }
            written.push(existing);
          }
        }
        return written;
      };
      const query = {
        onConflictDoNothing() {
          conflict = "ignore";
          return query;
        },
        onConflictDoUpdate({ set }: { set: Row }) {
          conflict = set;
          return query;
        },
        returning: async () => run().map((r) => ({ ...r })),
        then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
          new Promise((done) => done(run())).then(resolve, reject),
      };
      return query;
    },
  };
}

function relational(table: PgTable) {
  const findMany = async (options: { where?: SQL; limit?: number } = {}) => {
    const found = rowsOf(table).filter(matcher(table, options.where));
    found.sort((a, b) => ((a.round as number) ?? 0) - ((b.round as number) ?? 0));
    return structuredClone(found.slice(0, options.limit));
  };
  return { findMany, findFirst: async (options?: { where?: SQL }) => (await findMany(options))[0] };
}

export const db = {
  query: Object.fromEntries(
    ["cachedRaces", "cachedStandings", "cachedDrivers", "cachedCircuits", "cachedRaceDetails", "cachedNews", "sentNotifications", "pushSubscriptions", "errorLog", "appSettings", "notificationLog", "users"].map(
      (key) => [key, relational((schema as unknown as Record<string, PgTable>)[key])]
    )
  ),
  insert,
  transaction: async <T>(run: (tx: unknown) => Promise<T>): Promise<T> => run(db),
  delete: (table: PgTable) => ({
    where: (where: SQL) => {
      const run = () => {
        const rows = rowsOf(table);
        const match = matcher(table, where);
        store.set(getTableName(table), rows.filter((r) => !match(r)));
        return rows.filter(match);
      };
      return {
        returning: async () => run(),
        then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
          new Promise((done) => done(run())).then(resolve, reject),
      };
    },
  }),
};

export function resetDb(): void {
  store.clear();
  failing.clear();
}

export function failTable(table: PgTable): void {
  failing.add(getTableName(table));
}

export function healTable(table: PgTable): void {
  failing.delete(getTableName(table));
}

export function tableRows<T = Row>(table: PgTable): T[] {
  return (store.get(getTableName(table)) ?? []) as T[];
}
