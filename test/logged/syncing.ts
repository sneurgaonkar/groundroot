// What each route in src/core/api/syncing.ts leaves in the activity log: the actions, or why there are none.
export const syncingLogged: Record<string, string[] | string> = {
  previewCounting: "it only counts what would change, and saves nothing",
  saveSyncSettings: ["connection.sync_hours", "connection.counting"],
  saveCrmFields: ["connection.fields"],
};
