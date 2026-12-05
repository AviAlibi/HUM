interface SearchWindow {
  isFocused(): boolean;
  hide(): void;
}

export class SearchFocus {
  private restore: (() => void) | undefined;

  open(capture: () => (() => void) | undefined, show: () => void): void {
    // Reopening an unfocused prompt starts a new session at the user's new app.
    this.restore = capture();
    show();
  }

  close(window: SearchWindow): void {
    const restore = this.restore;
    this.restore = undefined;
    try {
      // Restore while we still own foreground activation rights on Windows.
      if (window.isFocused()) restore?.();
    } finally {
      window.hide();
    }
  }

  blur(window: SearchWindow): void {
    this.restore = undefined;
    window.hide();
  }
}
