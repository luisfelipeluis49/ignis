// opus-decoder prints every packet it cannot decode with console.error. The caller already learns
// of it from the decode result and logs a fixed event, so the printed line is dropped.

/**
 * Runs a synchronous call into the decoder without its "libopus ..." lines. Anything else printed
 * meanwhile goes through, and console.error is restored even when the call throws.
 */
export function withoutLibopusLines<T>(call: () => T): T {
  const original = console.error;
  console.error = (...args: unknown[]) => {
    const [first] = args;
    if (typeof first !== "string" || !first.startsWith("libopus ")) original(...args);
  };
  try {
    return call();
  } finally {
    console.error = original;
  }
}
