interface Cancellable {
  preventDefault(): void;
}

/** The part of Electron's `WebContents` this needs, so it can be tested without Electron. */
interface GuardedContents {
  on(event: "will-navigate" | "will-redirect" | "will-attach-webview", listener: (event: Cancellable) => void): unknown;
  setWindowOpenHandler(handler: () => { action: "deny" }): unknown;
}

/** The page never goes anywhere else and never opens another window or a webview. */
export function lockDownNavigation(contents: GuardedContents): void {
  const cancel = (event: Cancellable) => event.preventDefault();
  contents.on("will-navigate", cancel);
  contents.on("will-redirect", cancel);
  contents.on("will-attach-webview", cancel);
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
}
