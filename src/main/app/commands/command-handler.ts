import type { Command, CommandOf } from '@shared/contracts';
import type { ControllerContext } from '../controller-context';

/**
 * `persistQueue` asks the dispatcher to save the queue session after the
 * command; `done` means the command did not change the queue.
 */
export type CommandOutcome = 'persistQueue' | 'done';

export type CommandHandler<T extends Command['type']> = (
  app: ControllerContext,
  command: CommandOf<T>,
) => Promise<CommandOutcome>;

export type CommandHandlers<T extends Command['type']> = {
  [K in T]: CommandHandler<K>;
};
