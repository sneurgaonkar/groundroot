// Google Analytics, Search Console, Calendar and Ads with the key of a service account: a
// Google account for programs, which the owner makes and lets in to look.
import { addDays, localDay } from "../../core/dates.ts";
import { stateOf } from "../status.ts";
import type { Connector, ConnectionSettings } from "../types.ts";
import { adsReads } from "./ads.ts";
import { analyticsReads, checkReports } from "./analytics.ts";
import { calendarReads, checkCalendars } from "./calendar.ts";
import { askGoogle, type AskGoogle, type GoogleKind } from "./call.ts";
import { searchReads } from "./search.ts";

export function googleConnector(kind: GoogleKind, settings: ConnectionSettings): Omit<Connector, "describeAccess"> {
  const ask = askGoogle(kind, settings);
  if (kind === "google_calendar") return calendarConnector(ask, settings);
  const read = (kind === "google_analytics" ? analyticsReads : kind === "google_ads" ? adsReads : searchReads)(ask, settings);
  const connect = async () => {
    await read("choices", {});
    if (kind === "google_analytics") await checkReports(ask);
  };
  return {
    read,
    connect,
    status: () => stateOf(async () => {
      if (!settings.choice) return connect();
      // One real day, because an account can keep its key and lose a website.
      const day = addDays(localDay(new Date(), "UTC"), -3);
      await read("days.page", { position: null, from: day, to: day });
    }),
    // Only the owner can delete the key, in Google Cloud. The access note says so.
    disconnect: async () => {},
  };
}

function calendarConnector(ask: AskGoogle, settings: ConnectionSettings): Omit<Connector, "describeAccess"> {
  const connect = () => checkCalendars(ask, settings);
  return { read: calendarReads(ask, settings), connect, status: () => stateOf(connect), disconnect: async () => {} };
}
