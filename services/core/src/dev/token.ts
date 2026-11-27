// Mints a development token. Refuses outside IGNIS_ENV=dev.
//   dev-token [--user usr_ana] [--company cmp_dev] [--role member|admin]
import { parseArgs } from "node:util";
import { ROLES, type Role } from "@ignis/contracts";
import { signToken } from "../auth.ts";
import { loadEnv, loadRegion, loadSigningKey } from "../config.ts";
import { devId } from "./ids.ts";

const { values } = parseArgs({
  // pnpm passes a literal "--" through to the script.
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: {
    user: { type: "string", default: "usr_ana" },
    company: { type: "string", default: "cmp_dev" },
    role: { type: "string", default: "member" },
  },
});

if (loadEnv(process.env) !== "dev") throw new Error("dev-token only runs with IGNIS_ENV=dev");
if (!ROLES.includes(values.role as Role)) throw new Error(`--role must be ${ROLES.join(" or ")}`);

console.log(
  signToken(
    { company_id: devId(values.company), user_id: devId(values.user), role: values.role as Role },
    loadSigningKey(process.env),
    loadRegion(process.env, "dev"),
    "dev",
  ),
);
