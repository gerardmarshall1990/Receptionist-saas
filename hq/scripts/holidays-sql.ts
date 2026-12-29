/** Print the public_holidays seed rows for migration 22 from lib/holidays.ts: `npx tsx scripts/holidays-sql.ts 2026 2032`. */
import { nzHolidays } from "../lib/holidays";
const [from, to] = [Number(process.argv[2] ?? 2026), Number(process.argv[3] ?? 2032)];
const rows: string[] = [];
for (let y = from; y <= to; y++) for (const h of nzHolidays(y)) rows.push(`('${h.day}', '${h.name.replace(/'/g, "''")}')`);
console.log(`insert into public.public_holidays (day, name) values\n  ${rows.join(",\n  ")}\non conflict (day) do update set name = excluded.name;`);
