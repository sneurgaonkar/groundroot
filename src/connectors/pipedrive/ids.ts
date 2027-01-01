/** Pipedrive counts its records: 1, 2, 3. Other tools do too, so the form alone says nothing about where an ID is from. */
export const isPipedriveId = (id: unknown): id is string => typeof id === "string" && /^[1-9]\d{0,15}$/.test(id);
/** As text, or null for what isn't an ID. */
export const idText = (id: unknown): string | null => (isPipedriveId(String(id ?? "")) ? String(id) : null);
