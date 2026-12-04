import {
  appendFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  statSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';

export class Logger {
  constructor(private directory: string) {}

  setDirectory(directory: string): void {
    mkdirSync(directory, { recursive: true });
    this.directory = directory;
  }

  write(level: 'info' | 'error', message: string): void {
    try {
      mkdirSync(this.directory, { recursive: true });
      const file = join(this.directory, 'cadence.log');
      if (existsSync(file) && statSync(file).size > 2 * 1024 * 1024) {
        const previous = `${file}.1`;
        rmSync(previous, { force: true });
        renameSync(file, previous);
      }
      appendFileSync(
        file,
        `${new Date().toISOString()} ${level.toUpperCase()} ${message.replace(/[\r\n]+/g, ' ')}\n`,
      );
    } catch (error) {
      // Logging failure must not mask the original operation's error.
      console.error(
        'Cannot write Cadence log:',
        error,
        'Original event:',
        message,
      );
    }
  }
}
