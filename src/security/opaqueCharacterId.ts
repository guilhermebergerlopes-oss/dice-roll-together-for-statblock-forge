/**
 * Character IDs that cross the network must be opaque UUIDs generated and retained
 * locally by each player's Dice Roll Together plugin. Forge note paths are local IDs
 * and must never be used as network identifiers.
 */
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isOpaqueCharacterId(value: unknown): value is string {
  return typeof value === 'string' && UUID_V4.test(value);
}
