/**
 * Whether the typed Owner commands may be used (DEC-434, DEC-437, DEC-583,
 * DEC-727). Open since the Owner's separate yes of 2026-12-27, after all six
 * were rehearsed. `false` closes them again: each one then refuses before it
 * reads, asks or connects to anything. No argument, setting or file changes it.
 */
export const OWNER_COMMANDS_UNLOCKED: boolean = true;
