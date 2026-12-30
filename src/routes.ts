import { sampleRoutes } from "../sample/index.ts";
import { askRoutes } from "./ask/routes.ts";
import { brainRoutes } from "./brain/routes.ts";
import { uploadRoutes } from "./connectors/csv/routes.ts";
import { connectionRoutes } from "./connectors/routes.ts";
import { authRoutes } from "./core/auth/index.ts";
import type { Route } from "./core/http.ts";
import { moduleRoutes } from "./core/modules.ts";
import { metricRoutes } from "./metrics/routes.ts";
import { opsRoutes } from "./ops/index.ts";
import { yourDataRoutes } from "./your-data/routes.ts";

export const routes: Route[] = [...authRoutes, ...moduleRoutes, ...opsRoutes, ...connectionRoutes, ...uploadRoutes, ...metricRoutes, ...brainRoutes, ...askRoutes, ...yourDataRoutes, ...sampleRoutes];
