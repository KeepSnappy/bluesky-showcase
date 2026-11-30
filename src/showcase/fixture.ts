// Showcase fixture account and the links that drive it. No imports, so the
// seed and its checks can load this file with plain Node. The password is the
// public value the local fixture PDS seeds every account with; it is not a
// secret and opens nothing real.
export const SHOWCASE_READER_HANDLE = 'showcase-reader.test'
export const SHOWCASE_FIXTURE_PASSWORD = 'showcase-local-fixture-2025'

// The Showcase journey opens these links (outside any measured step) to sign
// the reader in or out without a login form. They live under `intent/`, so
// react-navigation ignores them (see src/lib/routes/linking.ts).
export const SHOWCASE_SIGN_IN_PATH = 'intent/showcase-signin'
export const SHOWCASE_SIGN_OUT_PATH = 'intent/showcase-signout'

/** Which Showcase account link a URL is, if any. */
export function showcaseAccountLink(url: string): 'signin' | 'signout' | null {
  const match =
    /^[a-z][a-z0-9+.-]*:\/\/intent\/showcase-(signin|signout)\/?(?:[?#].*)?$/i.exec(
      url,
    )
  if (!match) return null
  return match[1].toLowerCase() === 'signin' ? 'signin' : 'signout'
}
