// The page. The title, loading, error, "needs data" and late states are already
// handled around it, so it only shows a body that passed output.ts.
import type { ScreenProps } from "../../core/module.ts";
import { day } from "../../web/format.ts";
import { Rows, Section } from "../../web/parts.tsx";
import type { Body } from "./output.ts";

export default function Screen({ body }: ScreenProps<Body>) {
  return (
    <Section title="Latest campaigns">
      <Rows
        empty="No campaigns yet."
        items={body.campaigns.map((campaign) => ({
          id: campaign.id,
          title: campaign.name,
          detail: campaign.channel,
          aside: campaign.startsOn ? `Starts ${day(campaign.startsOn)}` : "No start date",
        }))}
      />
    </Section>
  );
}
