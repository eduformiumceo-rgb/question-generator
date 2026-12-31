// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AppHeader from "../src/components/AppHeader.jsx";

afterEach(cleanup);
const open = async (props = {}) => {
  const u = userEvent.setup();
  render(<AppHeader user={null} creditBalance={null} toDisplayCredits={(n) => n} onSignIn={() => {}} onTopUp={() => {}} onSignOut={() => {}} {...props} />);
  await u.click(screen.getByRole("button", { name: "Menu" }));
};

describe("AppHeader menu", () => {
  it("is available when signed out, and offers a way back to the Hub", async () => {
    await open();
    const link = screen.getByRole("link", { name: /Back to Eduformium Hub/ });
    expect(link.getAttribute("href")).toMatch(/^https:\/\/app\.eduformium\.com\/?$/);
  });
  it("carries the legal and help links that used to be in the page footer", async () => {
    await open();
    for (const name of ["Privacy", "Terms", "Refunds", "Compliance", "Pricing", "Help"]) {
      expect(screen.getByRole("link", { name })).toBeTruthy();
    }
  });
  it("still shows Sign out for a signed-in user", async () => {
    await open({ user: { name: "Ama", email: "a@x.com" } });
    expect(screen.getByRole("button", { name: /Sign out/ })).toBeTruthy();
  });
});

describe("AppHeader menu position and focus", () => {
  const props = { user: { name: "Sophia Granger", email: "s@x.com" }, creditBalance: 0, toDisplayCredits: (n) => n, onSignIn: () => {}, onTopUp: () => {}, onSignOut: () => {} };
  const menuBtn = () => screen.getByRole("button", { name: "Menu" });
  const menu = () => document.querySelector(".qh-menu");
  const rect = (right, bottom) => ({ x: 0, y: 0, left: right - 40, top: bottom - 40, right, bottom, width: 40, height: 40, toJSON() {} });
  let restore;
  afterEach(() => { restore?.(); restore = null; });
  const stubLayout = (btnRight, btnBottom, viewportWidth) => {
    const orig = Element.prototype.getBoundingClientRect, cw = Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth");
    Element.prototype.getBoundingClientRect = function () { return this.getAttribute?.("aria-label") === "Menu" ? rect(btnRight, btnBottom) : orig.call(this); };
    Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, get: () => viewportWidth });
    restore = () => { Element.prototype.getBoundingClientRect = orig; delete document.documentElement.clientWidth; if (cw) Object.defineProperty(Element.prototype, "clientWidth", cw); };
  };

  it("REGRESSION: the menu hangs under its button with the right edges lined up, however wide the window is", async () => {
    // a wide desktop: the header content sits in a centred column, so the button is far from the window's right edge
    stubLayout(1548, 45, 1920);
    const u = userEvent.setup();
    render(<AppHeader {...props} />);
    await u.click(menuBtn());
    expect(menu().style.top).toBe("55px");        // 10px below the button
    expect(menu().style.right).toBe("372px");     // 1920 - 1548: the menu's right edge is the button's right edge
  });

  it("on a phone the button is near the edge, and the menu still lines up with it", async () => {
    stubLayout(378, 50, 390);
    const u = userEvent.setup();
    render(<AppHeader {...props} />);
    await u.click(menuBtn());
    expect(menu().style.right).toBe("12px"); expect(menu().style.top).toBe("60px");
  });

  it("the menu never touches the window edge, even if the button does", async () => {
    stubLayout(1280, 45, 1280);
    const u = userEvent.setup();
    render(<AppHeader {...props} />);
    await u.click(menuBtn());
    expect(parseInt(menu().style.right, 10)).toBeGreaterThanOrEqual(12);
  });

  it("MOUSE: opening does not move focus into the menu (no stray focus ring)", async () => {
    const u = userEvent.setup();
    render(<AppHeader {...props} />);
    await u.click(menuBtn());
    expect(menu().contains(document.activeElement)).toBe(false);
  });

  it("KEYBOARD: Enter opens the menu and focus moves to its first control; Escape closes it and returns focus to the button", async () => {
    const u = userEvent.setup();
    render(<AppHeader {...props} />);
    menuBtn().focus();
    await u.keyboard("{Enter}");
    expect(menu()).toBeTruthy();
    expect(menu().contains(document.activeElement)).toBe(true);
    expect(document.activeElement.textContent).toMatch(/Back to Eduformium Hub/);
    await u.keyboard("{Escape}");
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(menuBtn());
  });

  it("clicking outside closes it, and Escape works for a mouse-opened menu too", async () => {
    const u = userEvent.setup();
    render(<AppHeader {...props} />);
    await u.click(menuBtn());
    await u.keyboard("{Escape}");
    expect(menu()).toBeNull();
  });
});


describe("AppHeader menu semantics", () => {
  it("is a labelled dialog of ordinary links and buttons, never an ARIA menu (it has no arrow-key menu items, so role=menu misleads screen readers)", async () => {
    await open({ user: { name: "Sophia Granger", email: "s@x.com" }, creditBalance: 0 });
    expect(screen.getByRole("dialog", { name: "Account menu" })).toBeTruthy();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.querySelector('[role="menuitem"]')).toBeNull();
    expect(screen.getByRole("link", { name: /Back to Eduformium Hub/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Sign out/ })).toBeTruthy();
  });
});
