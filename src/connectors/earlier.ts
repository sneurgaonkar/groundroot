import { isRecordId } from "./attio/ids.ts";
import { isPipedriveId } from "./pipedrive/ids.ts";
import { salesforceIds } from "./salesforce/ids.ts";

/** How a file under "Another CRM" may have named this record, before the same account was connected. */
export const earlierIds = (tool: string, id: string): string[] => (tool === "salesforce" ? salesforceIds(id) : (tool === "attio" && isRecordId(id)) || (tool === "pipedrive" && isPipedriveId(id)) ? [id] : []);
