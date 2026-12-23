/**
 * Ask the browser to keep this site's saved projects and recordings when space runs low or the site has not been
 * opened for a while. Called when something worth keeping is saved; the browser may refuse, which changes nothing.
 */
export function keepStorage(): void {
  void navigator.storage?.persist?.().catch(() => undefined);
}
