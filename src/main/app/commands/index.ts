import type { Command } from '@shared/contracts';
import type { ControllerContext } from '../controller-context';
import type {
  CommandHandler,
  CommandHandlers,
  CommandOutcome,
} from './command-handler';
import { appCommands, windowCommandTypes } from './app-commands';
import { libraryCommands } from './library-commands';
import { playlistCommands } from './playlist-commands';
import { queueCommands } from './queue-commands';

export { windowCommandTypes, type WindowCommand } from './app-commands';
export type { CommandOutcome } from './command-handler';

/** Downloads run on their own queue and never reach `runCommand`. */
export type QueuedCommand = Exclude<Command, { type: 'downloadSong' }>;

// Typed as a complete map so adding a command without a handler fails to compile.
const handlers: CommandHandlers<QueuedCommand['type']> = {
  ...libraryCommands,
  ...queueCommands,
  ...playlistCommands,
  ...appCommands,
};

export function runCommand(
  app: ControllerContext,
  command: QueuedCommand,
): Promise<CommandOutcome> {
  // TypeScript cannot correlate a union key with its handler; the map's type
  // guarantees each handler receives its own command type.
  const handler = handlers[command.type] as CommandHandler<
    QueuedCommand['type']
  >;
  return handler(app, command);
}

export function isWindowCommand(
  command: Command,
): command is Extract<Command, { type: (typeof windowCommandTypes)[number] }> {
  return (windowCommandTypes as readonly string[]).includes(command.type);
}
