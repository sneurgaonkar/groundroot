// What an owner gives Slack to make their own app, and the one text that this
// app may post. It imports nothing, because allowed.ts compares with it.

/** Posted once in each channel before anything there is read. allowed.ts lets no other text through. */
export const CHANNEL_NOTICE = "From now on, Groundroot reads this channel for our marketing team. It looks for sentences about our features and about questions that buyers ask. It keeps only those sentences, for 90 days, with a link to the message. It doesn't read earlier messages, replies in threads or direct messages. An owner of Groundroot can stop it at any time.";

/** A channel starts with C, and an old private one with G. A direct message starts with D and has no place here. */
export const CHANNEL_ID = /^[CG][A-Z0-9]{2,30}$/;

// https://docs.slack.dev/reference/app-manifest (December 2026). No right to read or list direct messages, on purpose.
const MANIFEST = {
  display_information: { name: "Groundroot", description: "Reads the channels it was invited to and that an owner picked." },
  features: { bot_user: { display_name: "Groundroot", always_online: false } },
  oauth_config: { scopes: { bot: ["channels:history", "groups:history", "channels:read", "groups:read", "chat:write", "users:read", "users:read.email"] } },
  settings: { org_deploy_enabled: false, socket_mode_enabled: false, token_rotation_enabled: false },
};
export const MANIFEST_TEXT = JSON.stringify(MANIFEST, null, 2);
export const MANIFEST_LINK = `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(MANIFEST))}`;
