// Secrets aren't in wrangler.jsonc, so `wrangler types` can't know them. This
// adds them to the interface it generates.
interface __BaseEnv_Env {
  SETUP_CODE: string;
  ENCRYPTION_SECRET: string;
}
interface __BaseEnv_Env {
  /** Optional. US dollars of AI a month, 20 if left out. 0 turns the AI off. */
  AI_MONTHLY_LIMIT_USD?: string;
  /** Optional. US dollars of AI a day, counted from midnight UTC. No daily limit if left out. */
  AI_DAILY_LIMIT_USD?: string;
}
