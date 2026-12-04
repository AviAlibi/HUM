import { useEffect, useState, type KeyboardEvent } from 'react';
import { FolderOpen, Keyboard, RotateCcw, Save } from 'lucide-react';
import {
  defaultShortcuts,
  shortcutActions,
  shortcutLabels,
  type ShortcutAction,
} from '../../../shared/contracts';
import { usePlayer } from '../state';
import { IconButton } from '../components';

function accelerator(event: KeyboardEvent<HTMLInputElement>): string | null {
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return null;
  const keys: Record<string, string> = {
    ' ': 'Space',
    ArrowRight: 'Right',
    ArrowLeft: 'Left',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    '+': 'Plus',
  };
  const key =
    keys[event.key] ??
    (event.key.length === 1 ? event.key.toUpperCase() : event.key);
  return [
    event.ctrlKey && 'Control',
    event.metaKey && 'Super',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
    key,
  ]
    .filter(Boolean)
    .join('+');
}

export function Settings() {
  const { state, run } = usePlayer();
  const [bindings, setBindings] =
    useState<Record<ShortcutAction, string>>(defaultShortcuts);
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (state) setBindings(state.settings.shortcuts);
  }, [state?.settings.shortcuts]);
  if (!state) return null;
  return (
    <section className="settings-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">MAKE IT YOURS</span>
          <h1>Settings</h1>
          <p className="muted">Your music, on your terms.</p>
        </div>
      </div>
      <div className="settings-card">
        <h2>
          <FolderOpen size={18} /> Music directory
        </h2>
        <p className="muted">
          Select a parent folder. Cadence creates Music, Playlists and logs
          inside it.
        </p>
        <code className="directory-path">
          {state.settings.libraryRoot || 'No directory selected'}
        </code>
        <div className="button-row">
          <button
            className="button secondary"
            disabled={state.busy}
            onClick={() => void run({ type: 'chooseRoot' })}
          >
            Choose directory
          </button>
          <button
            className="button secondary"
            disabled={!state.settings.libraryRoot}
            onClick={() => void run({ type: 'openLibraryFolder' })}
          >
            Open in Explorer
          </button>
        </div>
        <p className="hint">
          Only queue entries are removed by player controls. Music files are
          never deleted.
        </p>
      </div>
      <div className="settings-card">
        <div className="section-heading">
          <h2>
            <Keyboard size={18} /> Global shortcuts
          </h2>
          <button
            className="text-button"
            onClick={() => setBindings(defaultShortcuts)}
          >
            <RotateCcw size={13} /> Defaults
          </button>
        </div>
        <p className="muted">
          Click a binding and press your preferred combination. Escape cancels.
          Clear a binding to disable it.
        </p>
        <div className="shortcut-list">
          {shortcutActions.map((action) => (
            <div className="shortcut-row" key={action}>
              <label htmlFor={`binding-${action}`}>
                {shortcutLabels[action]}
              </label>
              <input
                id={`binding-${action}`}
                className={recording === action ? 'recording' : ''}
                readOnly
                aria-label={shortcutLabels[action]}
                value={
                  recording === action
                    ? 'Press a key combination...'
                    : bindings[action]
                }
                placeholder="Not bound"
                onFocus={() => setRecording(action)}
                onBlur={() => setRecording(null)}
                onKeyDown={(event) => {
                  if (event.key === 'Tab') return;
                  event.preventDefault();
                  if (event.key === 'Escape') {
                    setRecording(null);
                    event.currentTarget.blur();
                    return;
                  }
                  const result = accelerator(event);
                  if (result) {
                    setBindings({ ...bindings, [action]: result });
                    setRecording(null);
                    event.currentTarget.blur();
                  }
                }}
              />
              <IconButton
                label={`Clear ${shortcutLabels[action]} shortcut`}
                onClick={() => setBindings({ ...bindings, [action]: '' })}
              >
                ×
              </IconButton>
            </div>
          ))}
        </div>
        <div className="form-footer">
          <span className="hint">Changes apply when you save.</span>
          <button
            className="button primary"
            disabled={saving}
            onClick={() => {
              setSaving(true);
              void run({ type: 'saveShortcuts', shortcuts: bindings }).finally(
                () => setSaving(false),
              );
            }}
          >
            <Save size={15} /> {saving ? 'Saving...' : 'Save shortcuts'}
          </button>
        </div>
      </div>
      <div className="settings-card">
        <h2>Desktop & gaming</h2>
        <p className="muted">
          The widget stays above regular windows. Use borderless windowed mode
          for games; exclusive fullscreen and anti-cheat may block overlays or
          shortcuts. Quick search deliberately takes keyboard focus.
        </p>
        <p className="muted">
          In Stream Deck, add a System → Hotkey action using any saved binding.
          Closing the main window keeps music running in the tray. Use Quit to
          exit.
        </p>
      </div>
    </section>
  );
}
