// The environment, as infra/terraform/modules/directory sets it:
//   IGNIS_DIRECTORY_FILE        the entries, a JSON array of {domain, region, api_url} (required)
//   PORT                        default 8080
//   IGNIS_DIRECTORY_ORIGINS     browser origins allowed by CORS, comma-separated (default none)
//   IGNIS_DIRECTORY_PROXY_HOPS  proxies in front that append to X-Forwarded-For (default 0;
//                               1 behind one load balancer)
//   IGNIS_DIRECTORY_RATE_LIMIT  requests per client address in 60 seconds (default 100)

export class ConfigError extends Error {
  override name = "ConfigError";
  /** The variable's name, never its value. */
  readonly code: string;

  constructor(variable: string) {
    super(`${variable} is not valid`);
    this.code = variable;
  }
}

export interface Config {
  file: string;
  port: number;
  origins: ReadonlySet<string>;
  proxyHops: number;
  rateLimit: number;
}

export function readConfig(env: Record<string, string | undefined>): Config {
  function integer(name: string, fallback: number, min: number, max: number): number {
    const text = env[name];
    if (!text) return fallback;
    const value = Number(text);
    if (!/^\d+$/.test(text) || value < min || value > max) throw new ConfigError(name);
    return value;
  }

  const file = env.IGNIS_DIRECTORY_FILE;
  if (!file) throw new ConfigError("IGNIS_DIRECTORY_FILE");

  const origins = (env.IGNIS_DIRECTORY_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  // scheme://host[:port] as a browser sends it: no "*", no "null", no path.
  if (!origins.every((origin) => /^[a-z]+:\/\/[a-z0-9.-]+(:\d{1,5})?$/.test(origin)))
    throw new ConfigError("IGNIS_DIRECTORY_ORIGINS");

  return {
    file,
    port: integer("PORT", 8080, 0, 65535),
    origins: new Set(origins),
    proxyHops: integer("IGNIS_DIRECTORY_PROXY_HOPS", 0, 0, 5),
    rateLimit: integer("IGNIS_DIRECTORY_RATE_LIMIT", 100, 1, 1_000_000),
  };
}
