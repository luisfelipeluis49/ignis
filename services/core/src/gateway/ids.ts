// Every id the gateway makes is a UUID (D-011). The prefix that callers name ("seg", "int") says
// what the id is for and is not part of it.
import { newUuid } from "../ids.ts";

export const newId = (_prefix: string): string => newUuid();
