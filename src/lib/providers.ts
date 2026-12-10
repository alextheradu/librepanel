/**
 * The values LibreChat stores in a user's `provider` field. A social sign-in is
 * only accepted for an existing account when the provider matches this field;
 * a saved password keeps working whatever it says.
 */
export const SIGN_IN_PROVIDERS = [
  { id: "local", label: "Email and password" },
  { id: "google", label: "Google" },
  { id: "github", label: "GitHub" },
  { id: "discord", label: "Discord" },
  { id: "facebook", label: "Facebook" },
  { id: "apple", label: "Apple" },
  { id: "openid", label: "OpenID Connect" },
  { id: "saml", label: "SAML" },
  { id: "ldap", label: "LDAP" },
] as const;

export type SignInProvider = (typeof SIGN_IN_PROVIDERS)[number]["id"];

export const SIGN_IN_PROVIDER_IDS = SIGN_IN_PROVIDERS.map((p) => p.id) as [SignInProvider, ...SignInProvider[]];

export const providerLabel = (id: string): string => SIGN_IN_PROVIDERS.find((p) => p.id === id)?.label ?? id;
