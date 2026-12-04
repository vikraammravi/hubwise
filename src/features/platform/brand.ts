/** Platform (SaaS) identity: Hubwise. Change here to rebrand the superadmin surface. Never a client's (e.g. Ahaa's) branding. */
export const PLATFORM_NAME = "Hubwise";
export const PLATFORM_TAGLINE = "Hub-and-branch operations";
export const PLATFORM_CONSOLE_TITLE = `${PLATFORM_NAME} · Admin`;
/**
 * The console's sign-in address, like a business's (/aaha): /hubwise, /hubwise/forgot-password and
 * /hubwise/set-password. Reserved as a business address. The dashboard stays at /superadmin.
 */
export const PLATFORM_SIGN_IN = "/hubwise";
export const platformAuthPath = (page: "forgot-password" | "set-password") => `${PLATFORM_SIGN_IN}/${page}`;
