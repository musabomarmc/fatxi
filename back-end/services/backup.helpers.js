/** Name recorded on a backup ("by"). */
export const displayNameOf = (user) => `${user?.firstName ?? ""} ${user?.lastName ?? ""}`.trim() || user?.email || "Unknown";
