// What each route in src/core/api/copy-out.ts leaves in the activity log: the actions, or why there are none.
export const copyOutLogged: Record<string, string[] | string> = {
  // The copy itself adds a row when it ends.
  turnOnCopy: ["copy_out.on", "copy_out.finish"], changeCopy: ["copy_out.change"], copyNow: ["copy_out.start"], turnOffCopy: ["copy_out.off", "copy_out.delete", "copy_out.delete_finish"],
};
