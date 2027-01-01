/** Attio knows every record by one of these. */
export const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export const isRecordId = (id: unknown): id is string => typeof id === "string" && UUID.test(id);
