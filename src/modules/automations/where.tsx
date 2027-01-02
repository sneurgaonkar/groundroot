// Where a note goes: one menu with every place, and a line that says who will see it.
import { chatName, chatNames } from "../../core/chat.ts";
import { BY_ADDRESS, type Place } from "../../core/api/automations.ts";
import type { Returns } from "../../core/contract.ts";
import { SelectField } from "../../web/form.tsx";

export type Places = Returns<"automationPlaces">;
const ROLES = [["owner", "Every owner of this workspace"], ["editor", "Every editor"], ["reader", "Every reader"]] as const;

export const valueOf = (place: Place): string => (place.to === "person" ? `person:${place.id}` : place.to === "role" ? `role:${place.role}` : place.to);
export function placeOf(value: string): Place {
  const [to = "", id = ""] = value.split(":", 2);
  if (to === "person") return { to, id };
  if (to === "role") return { to, role: id as "owner" };
  return to === "owner" || to === "slack" || to === "teams" ? { to } : BY_ADDRESS;
}

/** `owner`: this is about something that has an owner in the CRM. A place that isn't there any more stays on the list, so that nothing changes by itself. */
export function WhereField({ name, label = "Where", places, owner, value, onChange }: { name: string; label?: string; places: Places; owner: boolean; value: Place; onChange: (place: Place) => void }) {
  const { chats, app, people } = places;
  const now = valueOf(value);
  const groups = [
    { label: "Your team's chat", options: [{ value: "chat", label: `${chatNames(chats)}, where Groundroot's other notes go` }, ...(chats.length > 1 ? chats.map((one) => ({ value: one, label: `Only ${chatName(one)}` })) : [])] },
    ...(app ? [{ label: "A direct message in Slack", options: [...(owner ? [{ value: "owner", label: "Its owner in the CRM" }] : []), ...people.map(({ id, name }) => ({ value: `person:${id}`, label: name })), ...ROLES.map(([role, label]) => ({ value: `role:${role}`, label }))] }] : []),
  ];
  const missing = value.to === "person" && !value.id;
  const isListed = groups.some(({ options }) => options.some((one) => one.value === now));
  return (
    <>
      <SelectField name={name} label={label} value={now} groups={[...(missing ? [{ label: "Still to pick", options: [{ value: now, label: "Pick someone" }] }] : []), ...groups, ...(isListed || missing ? [] : [{ label: "Picked before", options: [{ value: now, label: value.to === "person" ? "Someone who isn't here any more" : `Only ${value.to}` }] }])]} onChange={(next) => onChange(placeOf(next))} />
      {!app && <p className="muted">To write to a person, an owner connects Slack channels under Connections.</p>}
    </>
  );
}

/** Who reads it, so that someone can decide whether a name may stand in it. */
export function whoSees(place: Place): string {
  switch (place.to) {
    case "owner": return "Only the owner sees it, in a direct message.";
    case "person": return "Only this person sees it, in a direct message.";
    case "role": return "Each of them sees it, in a direct message of their own.";
    default: return "Everyone in that channel sees it.";
  }
}
