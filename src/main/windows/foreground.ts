import koffi from 'koffi';

type Pointer = bigint | null;
let capture: (() => (() => void) | undefined) | undefined;

function windowsCapture(): () => (() => void) | undefined {
  const user32 = koffi.load('user32.dll');
  const foreground = user32.func(
    'void * __stdcall GetForegroundWindow()',
  ) as () => Pointer;
  const isWindow = user32.func('int __stdcall IsWindow(void *window)') as (
    window: Pointer,
  ) => number;
  const activate = user32.func(
    'int __stdcall SetForegroundWindow(void *window)',
  ) as (window: Pointer) => number;
  const processId = user32.func(
    'uint32_t __stdcall GetWindowThreadProcessId(void *window, _Out_ uint32_t *pid)',
  ) as (window: Pointer, pid: number[]) => number;
  return () => {
    const window = foreground();
    if (!window) return;
    const pid = [0];
    if (!processId(window, pid))
      throw new Error('Cannot identify the previous foreground window.');
    return () => {
      const currentPid = [0];
      // A closed window (or a reused handle) is no longer a restoration target.
      if (
        !isWindow(window) ||
        !processId(window, currentPid) ||
        currentPid[0] !== pid[0]
      )
        return;
      if (!activate(window))
        throw new Error(
          'Windows refused to restore focus to the previous app.',
        );
    };
  };
}

function macCapture(): () => (() => void) | undefined {
  const objc = koffi.load('/usr/lib/libobjc.A.dylib');
  const getClass = objc.func('void *objc_getClass(const char *name)') as (
    name: string,
  ) => Pointer;
  const selector = objc.func('void *sel_registerName(const char *name)') as (
    name: string,
  ) => Pointer;
  const object = objc.func('objc_msgSend', 'void *', ['void *', 'void *']) as (
    receiver: Pointer,
    selector: Pointer,
  ) => Pointer;
  const pid = objc.func('objc_msgSend', 'int32_t', ['void *', 'void *']) as (
    receiver: Pointer,
    selector: Pointer,
  ) => number;
  const runningApp = objc.func('objc_msgSend', 'void *', [
    'void *',
    'void *',
    'int32_t',
  ]) as (receiver: Pointer, selector: Pointer, pid: number) => Pointer;
  const activate = objc.func('objc_msgSend', 'bool', [
    'void *',
    'void *',
    'uint64_t',
  ]) as (receiver: Pointer, selector: Pointer, options: number) => boolean;
  return () => {
    const workspace = object(
      getClass('NSWorkspace'),
      selector('sharedWorkspace'),
    );
    const application = object(workspace, selector('frontmostApplication'));
    if (!application) return;
    const process = pid(application, selector('processIdentifier'));
    return () => {
      const previous = runningApp(
        getClass('NSRunningApplication'),
        selector('runningApplicationWithProcessIdentifier:'),
        process,
      );
      if (!previous) return;
      if (!activate(previous, selector('activateWithOptions:'), 0))
        throw new Error('macOS refused to restore focus to the previous app.');
    };
  };
}

export function captureForeground(): (() => void) | undefined {
  if (!capture) {
    if (process.platform === 'win32') capture = windowsCapture();
    else if (process.platform === 'darwin') capture = macCapture();
    else
      throw new Error(
        'Quick Add focus restoration supports Windows and macOS only.',
      );
  }
  return capture();
}
