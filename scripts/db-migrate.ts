import { migrate } from "./migrate";
const url = process.env.DATABASE_OWNER_URL;
if (!url) throw new Error("DATABASE_OWNER_URL fehlt");
migrate(url).catch((e: Error) => { console.error(e.message); process.exit(1); });
