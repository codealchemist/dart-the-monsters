/** A sent transfer the receiver hasn't accepted reverts after this long. */
export const TRANSFER_TTL = 48 * 60 * 60 * 1000;
/**
 * The most coins one transfer can carry: a little more than the whole shop
 * costs. The server can't see a player's real balance (coins live on the
 * device), so this caps what a faked balance can hand out at once.
 */
export const MAX_TRANSFER = 1_500_000;
/** The most transfers one player can create in TRANSFER_TTL. */
export const MAX_SENDS = 20;
