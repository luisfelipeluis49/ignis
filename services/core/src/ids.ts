// Ids are UUIDs everywhere they are made or accepted (D-011).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && UUID.test(value);

/** UUIDv7: ids sort by the time they were made. */
export const newUuid = (): string => Bun.randomUUIDv7();
