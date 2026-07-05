/**
 * Access control for pi-feishu — whitelist-based authorization.
 */

export type AccessDecision =
  | { allowed: true }
  | { allowed: false; action: "ignore" | "reject" };

export class AccessControl {
  private readonly whitelist: Set<string>;
  private readonly unauthorizedBehavior: "ignore" | "reject";

  constructor(allowedOpenIds: string[], unauthorizedBehavior: "ignore" | "reject") {
    this.whitelist = new Set(allowedOpenIds);
    this.unauthorizedBehavior = unauthorizedBehavior;
  }

  check(openId: string): AccessDecision {
    // Empty whitelist = allow all (default for personal use)
    if (this.whitelist.size === 0) return { allowed: true };
    if (this.whitelist.has(openId)) return { allowed: true };
    return { allowed: false, action: this.unauthorizedBehavior };
  }
}
