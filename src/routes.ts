import { sampleRoutes } from "../sample/index.ts";
import { authRoutes } from "./core/auth/index.ts";
import type { Route } from "./core/http.ts";
import { moduleRoutes } from "./core/modules.ts";
import { opsRoutes } from "./ops/index.ts";

export const routes: Route[] = [...authRoutes, ...moduleRoutes, ...opsRoutes, ...sampleRoutes];
