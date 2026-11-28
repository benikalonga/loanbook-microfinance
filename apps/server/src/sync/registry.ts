import { loanCommands } from '../domain/loans';
import type { CommandRegistry } from './engine';

export const registry: CommandRegistry = {
  ...loanCommands,
};
