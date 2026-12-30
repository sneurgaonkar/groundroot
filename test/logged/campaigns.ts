// What each route in src/core/api/campaigns.ts leaves in the activity log: the actions, or why there are none.
export const campaignsLogged: Record<string, string[] | string> = {
  addCampaign: ["campaign.add"], editCampaign: ["campaign.edit"], moveCampaign: ["campaign.move"], deleteCampaign: ["campaign.delete"], adoptCampaign: ["campaign.add"],
  addStep: ["campaign.checklist"], tickStep: ["campaign.checklist"], removeStep: ["campaign.checklist"],
  addLink: ["campaign.link"], removeLink: ["campaign.link"],
  logChange: ["change.log"], removeChange: ["change.remove"],
};
