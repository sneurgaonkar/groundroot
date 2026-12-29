// Secrets aren't in wrangler.jsonc, so `wrangler types` can't know them. This
// adds them to the interface it generates.
interface __BaseEnv_Env {
  SETUP_CODE: string;
  ENCRYPTION_SECRET: string;
}
