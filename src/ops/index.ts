import type { Route } from "../core/http.ts";
import { alertRoutes } from "./alerts.ts";
import { auditRoutes } from "./audit.ts";
import { backupRoutes } from "./backup.ts";
import { healthRoutes } from "./health.ts";
import { restoreRoutes } from "./restore.ts";

export const opsRoutes: Route[] = [...healthRoutes, ...alertRoutes, ...auditRoutes, ...backupRoutes, ...restoreRoutes];
