/**
 * Whether the typed Owner commands may be used (DEC-434, DEC-437, DEC-583,
 * DEC-727). `false`: each one refuses before it reads, asks or connects to
 * anything. No argument, setting or file changes it: unlocking them is this one
 * word, in a change of its own, after the Owner's separate yes.
 */
export const OWNER_COMMANDS_UNLOCKED: boolean = false;
