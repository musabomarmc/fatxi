/** Anything in the Recycle Bin is deleted permanently this many days after it was deleted. */
export const RECYCLE_BIN_DAYS = 30;
const DAY = 86_400_000;

/** When an item deleted at `deletedAt` will be deleted automatically. */
export const autoDeleteAt = (deletedAt) => (deletedAt ? new Date(new Date(deletedAt).getTime() + RECYCLE_BIN_DAYS * DAY) : null);
