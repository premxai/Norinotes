import { Hono } from "hono";
import { and, asc, atsAccounts as accounts, eq } from "@norinote/db";
import { requireUser } from "../auth/session.js";
import { isUuid } from "../http.js";
import type { AppEnv, Ctx } from "../types.js";

export function accountRoutes(ctx: Ctx): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const auth = requireUser(ctx);
  const { id, userId, atsType, tenantHost, companyName, email, status, lastUsedAt, createdAt } = accounts;

  routes.get("/", auth, async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await ctx.db.select({ id, atsType, tenantHost, companyName, email, status, lastUsedAt, createdAt })
      .from(accounts).where(eq(userId, c.get("user").id)).orderBy(asc(tenantHost)));
  });

  routes.delete("/:id", auth, async (c) => {
    const key = c.req.param("id");
    const [removed] = isUuid(key) ? await ctx.db.delete(accounts)
      .where(and(eq(userId, c.get("user").id), eq(id, key))).returning({ id }) : [];
    return removed ? c.body(null, 204) : c.json({ error: "Account not found" }, 404);
  });
  return routes;
}
