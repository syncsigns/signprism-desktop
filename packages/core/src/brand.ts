/** The name, attribution and address the app shows. Settings, never literals elsewhere. */
export interface Brand {
  name: string;
  attribution: string;
  address: string;
  scheme: string;
  /** The address of the demo video, or "" until there is one. */
  demoVideo: string;
  /** The Mac installer's https address, or "" when it is not set (or is not https). */
  macDownload: string;
  /** The Windows installer's https address, or "" when it is not set (or is not https). */
  windowsDownload: string;
}

export const DEFAULT_BRAND: Brand = {
  name: "SignPrism",
  attribution: "by SyncSigns",
  address: "signprism.app",
  scheme: "signprism",
  demoVideo: "",
  macDownload: "",
  windowsDownload: "",
};

type Env = Readonly<Record<string, string | undefined>>;

function pick(env: Env, key: string, fallback: string): string {
  const value = env[key]?.trim();
  return value ? value : fallback;
}

/**
 * The setting when it is an https address with a host and no user name or password in it (which every visitor's page
 * would show); "" for anything else. Parsed with `new URL` in a try, not
 * URL.canParse: this file is in every page's bundle, and Safari before 17 has no URL.canParse.
 */
function httpsAddress(env: Env, key: string): string {
  try {
    const url = new URL(env[key]?.trim() ?? "");
    return url.protocol === "https:" && url.hostname && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

export function brandFrom(env: Env): Brand {
  return {
    name: pick(env, "STT_NAME", DEFAULT_BRAND.name),
    attribution: pick(env, "STT_ATTRIBUTION", DEFAULT_BRAND.attribution),
    address: pick(env, "STT_ADDRESS", DEFAULT_BRAND.address),
    scheme: DEFAULT_BRAND.scheme,
    demoVideo: pick(env, "STT_DEMO_VIDEO", DEFAULT_BRAND.demoVideo),
    macDownload: httpsAddress(env, "STT_MAC_DOWNLOAD"),
    windowsDownload: httpsAddress(env, "STT_WINDOWS_DOWNLOAD"),
  };
}

// `process` does not exist in a browser bundle, so reach it through globalThis. A browser bundle sees
// the defaults unless the build defines these variables.
const env = (globalThis as { process?: { env?: Env } }).process?.env ?? {};

export const brand: Brand = brandFrom(env);
