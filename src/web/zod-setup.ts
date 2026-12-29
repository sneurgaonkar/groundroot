// Zod speeds itself up by building code from text, which our content rules
// forbid. This must be the first import, before any schema is used.
import { z } from "zod";

z.config({ jitless: true });
