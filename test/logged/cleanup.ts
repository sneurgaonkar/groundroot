// What each route in src/core/api/cleanup.ts leaves in the activity log: the actions, or why there are none.
export const cleanupLogged: Record<string, string[] | string> = {
  lookAgain: ["cleanup.look"],
  // The work that follows adds a row for each record.
  approveChanges: ["cleanup.approve", "cleanup.change"], undoChanges: ["cleanup.undo", "cleanup.restore"], stopChanges: ["cleanup.stop"],
  sortProposals: ["cleanup.sort"], allowChanges: ["cleanup.writes_on"], endChanges: ["cleanup.writes_off"],
};
