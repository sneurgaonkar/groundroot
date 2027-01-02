// What each route in src/core/api/automations.ts leaves in the activity log: the actions, or why there are none.
export const automationsLogged: Record<string, string[] | string> = {
  addAutomation: ["automation.add"], changeAutomation: ["automation.change"], restoreAutomation: ["automation.restore", "routine.restore"],
  muteAutomation: "it only changes what this person gets", switchAutomation: ["automation.on", "automation.off"], removeAutomation: ["automation.remove"],
  tryAutomation: "it only shows what would happen",
  sayAutomation: "it only fills in the form, and nothing is saved", addRoutine: ["routine.add"], changeRoutine: ["routine.change"], runRoutine: ["routine.run"],
};
