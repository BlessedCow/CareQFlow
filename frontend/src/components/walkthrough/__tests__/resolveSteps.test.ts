import { describe, expect, it } from "vitest";
import { resolveWalkthroughSteps } from "../steps/resolveSteps";

const adminPages = ["adminUsers", "adminAudit", "adminSystem", "adminAlerts"];
const writeStepIds = [
  "add-authorization",
  "authorization-form",
  "client-information",
  "facility",
  "level-of-care",
  "insurance",
  "authorization-type",
  "submission-method",
  "pdf-intake",
  "save-authorization",
];

describe("resolveWalkthroughSteps", () => {
  it.each(["Admin", "UR", "Read Only"])(
    "returns a unique and non-blocking sequence for %s",
    (role) => {
      const steps = resolveWalkthroughSteps(role);
      const ids = steps.map((step) => step.id);

      expect(ids[0]).toBe("welcome");
      expect(ids[ids.length - 1]).toBe("finish");
      expect(new Set(ids).size).toBe(ids.length);
      expect(steps.slice(1, -1).every((step) => !!step.target)).toBe(true);
      expect(
        steps.every((step) => !("requiredAction" in step))
      ).toBe(true);
    }
  );

  it("includes all UR lesson IDs and administrative pages for Admin", () => {
    const adminSteps = resolveWalkthroughSteps("Admin");
    const adminIds = adminSteps.map((step) => step.id);

    for (const step of resolveWalkthroughSteps("UR")) {
      expect(adminIds).toContain(step.id);
    }
    for (const page of adminPages) {
      expect(adminSteps.some((step) => step.page === page)).toBe(true);
    }
  });

  it("excludes administrative pages from UR and Read Only", () => {
    for (const role of ["UR", "Read Only"]) {
      expect(
        resolveWalkthroughSteps(role).some((step) =>
          adminPages.includes(step.page) || step.id.startsWith("admin-")
        )
      ).toBe(false);
    }
  });

  it("excludes authorization creation and restricted analytics from Read Only", () => {
    const steps = resolveWalkthroughSteps("Read Only");

    expect(steps.some((step) => step.page === "denial-insights")).toBe(false);
    expect(steps.some((step) => writeStepIds.includes(step.id))).toBe(false);
    expect(steps.some((step) => step.id === "record-review")).toBe(true);
  });

  it.each(["Admin", "UR", "Read Only"])("orders the workspaces and preferences for %s", (role) => {
    const ids = resolveWalkthroughSteps(role).map((step) => step.id);
    expect(ids.slice(1, 5)).toEqual(["dashboard", "display-preferences", "session-display", "dashboard-cards"]);
    expect(ids.indexOf("voided-authorizations")).toBeLessThan(ids.indexOf("denials-workspace"));
    expect(ids.indexOf("personal-notes")).toBeLessThan(ids.indexOf("settings"));
    if (role !== "Read Only") {
      expect(ids.indexOf("denial-insights")).toBe(ids.indexOf("denials-dashboard") + 1);
    }
    if (role === "Admin") {
      expect(ids.indexOf("admin-user-notes")).toBe(ids.indexOf("personal-notes") + 1);
      expect(ids.indexOf("admin-alerts")).toBeLessThan(ids.indexOf("admin-users"));
    }
  });

  it("targets the authorization submit button rather than its container", () => {
    const step = resolveWalkthroughSteps("UR").find((item) => item.id === "save-authorization");
    expect(step?.target).toBe('[data-walkthrough="auth-submit"]');
  });

  it("defaults unknown roles to the Read Only sequence", () => {
    expect(resolveWalkthroughSteps("unknown")).toBe(
      resolveWalkthroughSteps("Read Only")
    );
  });
});
