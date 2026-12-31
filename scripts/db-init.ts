/** Creates the Turso tables if they do not exist yet. Safe to run repeatedly. */
import "dotenv/config";
import { ensureSchema } from "../src/lib/db";

ensureSchema()
  .then(() => {
    console.log("Database schema is ready.");
    process.exit(0);
  })
  .catch((e) => {
    console.error("Schema init failed:", e);
    process.exit(1);
  });
