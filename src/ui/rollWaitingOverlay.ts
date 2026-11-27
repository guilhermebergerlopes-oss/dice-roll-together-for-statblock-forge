/** Displays a blocking, accessible wait screen while a player awaits the GM's roll result. */
export function showRollWaitingOverlay(title: string, description: string): () => void {
  const overlay = document.createElement('div');
  overlay.className = 'drt-roll-wait-overlay';
  overlay.setAttribute('role', 'presentation');

  const dialog = document.createElement('section');
  dialog.className = 'drt-roll-wait-dialog';
  dialog.setAttribute('role', 'status');
  dialog.setAttribute('aria-live', 'polite');
  dialog.setAttribute('aria-busy', 'true');
  dialog.setAttribute('aria-modal', 'true');
  dialog.tabIndex = -1;

  const spinner = document.createElement('span');
  spinner.className = 'drt-roll-wait-spinner';
  spinner.setAttribute('aria-hidden', 'true');

  const heading = document.createElement('h2');
  heading.className = 'drt-roll-wait-title';
  heading.textContent = title;

  const message = document.createElement('p');
  message.className = 'drt-roll-wait-description';
  message.textContent = description;

  dialog.append(spinner, heading, message);
  overlay.append(dialog);
  const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  document.body.append(overlay);
  dialog.focus({ preventScroll: true });
  overlay.addEventListener('keydown', (event) => {
    if (event.key === 'Tab' || event.key === 'Escape') event.preventDefault();
  });

  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    overlay.remove();
    if (previouslyFocused?.isConnected) previouslyFocused.focus({ preventScroll: true });
  };
}
