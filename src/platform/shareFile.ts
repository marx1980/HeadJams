/**
 * Hand a file to the phone's share menu. The menu opens only in answer to a tap, and making the file can take longer
 * than the browser remembers one: then it needs another tap, with the file at hand.
 */
export type ShareOutcome = 'shared' | 'cancelled' | 'needs-tap' | 'unsupported';

export async function shareFile(file: File): Promise<ShareOutcome> {
  if (!navigator.canShare?.({ files: [file] })) return 'unsupported';
  try {
    // The file alone: with a title or a text, some apps on an iPhone send that instead.
    await navigator.share({ files: [file] });
    return 'shared';
  } catch (error) {
    const name = error instanceof Error || error instanceof DOMException ? error.name : '';
    // InvalidStateError: tapped twice, and the menu is already open.
    return name === 'AbortError' || name === 'InvalidStateError' ? 'cancelled' : name === 'NotAllowedError' ? 'needs-tap' : 'unsupported';
  }
}
