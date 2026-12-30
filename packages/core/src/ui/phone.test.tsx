// @vitest-environment jsdom
// The panels on a phone: what decides a phone, no keyboard hints inside PhoneProvider, and Share as a
// destination, its sheet closed with nothing chosen taking the person back to the check panel.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createReplayBackend } from "../backend/replay";
import { strings } from "../copy/strings";
import { initialSession, type SessionState } from "../session/machine";
import type { SendOutcome } from "../session/useSession";
import { SHIPPED_CONTEXTS } from "../shape/presets";
import type { Destination } from "../types";
import { announcement, Composer, type ComposerSettings, type SendExtra } from "./Composer";
import { ErrorCard } from "./ErrorCard";
import { WaitingPanel } from "./StatusPanels";
import { hasShareSheet, isPhone, PHONE_SCREEN_MAX, PhoneProvider, type PhoneWindow, TOUCH_ONLY } from "./phone";
import { fakeDevices, shapedOf, stubMedia, translationOf } from "./testkit";

/** A window whose pointer and screen are as given. */
function win(o: { coarse: boolean; hover: boolean; screen: [number, number] }): PhoneWindow {
  return {
    matchMedia: (q: string) => ({ matches: q === TOUCH_ONLY ? o.coarse && !o.hover : false }),
    screen: { width: o.screen[0], height: o.screen[1] },
  };
}

describe("isPhone: a finger on the screen, no mouse to hover, and a phone-sized screen", () => {
  test("a phone, held upright or sideways, is a phone", () => {
    expect(isPhone(win({ coarse: true, hover: false, screen: [390, 844] }))).toBe(true);
    expect(isPhone(win({ coarse: true, hover: false, screen: [844, 390] }))).toBe(true);
    expect(isPhone(win({ coarse: true, hover: false, screen: [375, 667] }))).toBe(true);
    expect(isPhone(win({ coarse: true, hover: false, screen: [430, 932] }))).toBe(true);
  });

  test("a tablet is not a phone, the smallest iPad's screen included", () => {
    expect(PHONE_SCREEN_MAX).toBe(600);
    expect(isPhone(win({ coarse: true, hover: false, screen: [744, 1133] }))).toBe(false);
    expect(isPhone(win({ coarse: true, hover: false, screen: [768, 1024] }))).toBe(false);
    expect(isPhone(win({ coarse: true, hover: false, screen: [1133, 744] }))).toBe(false);
  });

  test("a computer is not a phone: a touch laptop's mouse hovers, and a narrow window on a computer is still a computer", () => {
    // A touch laptop: its primary pointer is the trackpad, which hovers.
    expect(isPhone(win({ coarse: false, hover: true, screen: [1440, 900] }))).toBe(false);
    // A computer whose screen is small, as a test's stand-in: still a mouse that hovers.
    expect(isPhone(win({ coarse: false, hover: true, screen: [390, 844] }))).toBe(false);
    // Coarse but hovering (a game console's pointer, a stylus that hovers): not a phone.
    expect(isPhone(win({ coarse: true, hover: true, screen: [390, 844] }))).toBe(false);
  });

  test("nothing to read (the server, a window with no matchMedia or no screen) is not a phone", () => {
    expect(isPhone(undefined)).toBe(false);
    expect(isPhone({ screen: { width: 390, height: 844 } })).toBe(false);
    expect(isPhone({ matchMedia: () => ({ matches: true }) })).toBe(false);
    expect(isPhone(win({ coarse: true, hover: false, screen: [0, 0] }))).toBe(false);
  });

  test("the query asks for the primary pointer coarse and no hover", () => {
    expect(TOUCH_ONLY).toBe("(pointer: coarse) and (hover: none)");
  });

  test("the share sheet is there only where navigator.share is a function", () => {
    expect(hasShareSheet({ share: () => Promise.resolve() })).toBe(true);
    expect(hasShareSheet({})).toBe(false);
    expect(hasShareSheet({ share: "yes" })).toBe(false);
    expect(hasShareSheet(undefined)).toBe(false);
  });
});

beforeEach(stubMedia);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SETTINGS: ComposerSettings = {
  names: [],
  noticeSeen: true,
  contexts: SHIPPED_CONTEXTS,
  fallback: { style: "message", after: "check", language: "en" },
  onNoticeSeen: () => {},
  onContextChosen: () => {},
};

const settle = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });

/** The browser version's panels as a page draws them: Copy and Share, no tracker, inside PhoneProvider when `phone`. */
function setup(o: { phone: boolean; destinations?: Destination[]; send?: (d: Destination) => Promise<SendOutcome> }) {
  const fake = fakeDevices({ tracker: false });
  const onSend = vi.fn<(d: Destination, english: string, s: SessionState, extra: SendExtra) => Promise<SendOutcome>>(async (d) => o.send?.(d));
  const composer = (
    <Composer
      backend={createReplayBackend([{ translation: translationOf("I can meet Friday"), shaped: shapedOf("I can meet on Friday.") }])}
      destinations={o.destinations ?? ["copy", "share"]}
      onSend={onSend}
      context={{ appName: null }}
      settings={SETTINGS}
      devices={fake.devices}
    />
  );
  const view = render(o.phone ? <PhoneProvider value>{composer}</PhoneProvider> : composer);
  return { ...view, onSend };
}

/** Sign, then Done, to the check panel. */
async function toCheck() {
  fireEvent.click(screen.getByRole("button", { name: strings.panel.sign }));
  await settle();
  const done = await screen.findByRole("button", { name: strings.camera.done });
  await waitFor(() => expect((done as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(done);
  await screen.findByRole("heading", { name: strings.check.title });
  await waitFor(() => expect((screen.getByRole("button", { name: strings.destinations.copy.full }) as HTMLButtonElement).disabled).toBe(false));
}

describe("on a phone", () => {
  test("no keyboard hints on any panel: the camera panel's Esc, the check panel's Enter and Esc", async () => {
    const h = setup({ phone: true });
    fireEvent.click(screen.getByRole("button", { name: strings.panel.sign }));
    await settle();
    await screen.findByRole("button", { name: strings.camera.done });
    expect(h.container.querySelectorAll("kbd")).toHaveLength(0);
    await waitFor(() => expect((screen.getByRole("button", { name: strings.camera.done }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: strings.camera.done }));
    await screen.findByRole("heading", { name: strings.check.title });
    expect(h.container.querySelectorAll("kbd")).toHaveLength(0);
  });

  test("off a phone the same panels keep their keyboard hints", async () => {
    const h = setup({ phone: false });
    await toCheck();
    const keys = Array.from(h.container.querySelectorAll("kbd")).map((k) => k.textContent);
    expect(keys).toContain(strings.panel.enter);
    expect(keys).toContain(strings.panel.esc);
  });

  test("Share is a destination with its own words and icon, and the done panel says it was shared", async () => {
    const h = setup({ phone: true });
    await toCheck();
    const buttons = Array.from(h.container.querySelectorAll("[data-destination]")).map((b) => b.textContent);
    expect(buttons).toEqual([strings.destinations.copy.full, strings.destinations.share.full]);
    fireEvent.click(screen.getByRole("button", { name: strings.destinations.share.full }));
    await screen.findByRole("heading", { name: strings.done.share });
    expect(h.onSend).toHaveBeenCalledTimes(1);
    expect(h.onSend.mock.calls[0]![0]).toBe("share");
    expect(h.onSend.mock.calls[0]![1]).toBe("I can meet on Friday.");
  });

  test("the share sheet closed with nothing chosen (notSent): back to the check panel, with no error, and Share again", async () => {
    let answer: SendOutcome = { notSent: true };
    const h = setup({ phone: true, send: async () => answer });
    await toCheck();
    fireEvent.click(screen.getByRole("button", { name: strings.destinations.share.full }));
    await settle();
    await waitFor(() => expect(h.container.querySelector("[data-stage]")!.getAttribute("data-stage")).toBe("check"));
    expect(screen.getByText("I can meet on Friday.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: strings.errors.codes.send_failed.title })).toBeNull();
    answer = undefined;
    await waitFor(() => expect((screen.getByRole("button", { name: strings.destinations.share.full }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: strings.destinations.share.full }));
    await screen.findByRole("heading", { name: strings.done.share });
    expect(h.onSend).toHaveBeenCalledTimes(2);
  });
});

describe("a refusal that names Email draft and Post, on a phone", () => {
  const CODES = ["messages_spent", "spoken_too_long", "spoken_spent"] as const;

  test("on a phone names Copy alone, never email or post; the title is the same", () => {
    for (const code of CODES) {
      const view = render(<PhoneProvider value><ErrorCard code={code} canRetry={false} canGoBack send={() => {}} /></PhoneProvider>);
      expect(screen.getByRole("heading", { name: strings.errors.codes[code].title }), code).toBeTruthy();
      expect(screen.getByText(strings.errors.onPhone[code]), code).toBeTruthy();
      expect(view.container.textContent, code).not.toMatch(/email|post/i);
      expect(view.container.textContent, code).toMatch(/copy it/);
      view.unmount();
    }
  });

  test("on a computer keeps its words, Email and Post named", () => {
    for (const code of CODES) {
      const view = render(<ErrorCard code={code} canRetry={false} canGoBack send={() => {}} />);
      expect(screen.getByText(strings.errors.codes[code].body), code).toBeTruthy();
      expect(strings.errors.codes[code].body, code).toMatch(/email it or post it/);
      view.unmount();
    }
  });
});

describe("a slow send on a phone: the way back, and the slow line only where nothing waits on the person", () => {
  test("a slow Share shows Back to your English and no \"taking longer than usual\" line: the person may still be choosing in the sheet", () => {
    const onBack = vi.fn();
    const view = render(<PhoneProvider value><WaitingPanel stage="sending" destination="share" waitingMs={0} cut={null} slow onCancel={() => {}} onBack={onBack} /></PhoneProvider>);
    expect(screen.getByRole("heading", { name: strings.working.share })).toBeTruthy();
    expect(screen.queryByText(strings.working.slow)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: strings.errors.back }));
    expect(onBack).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test("a slow Copy still shows both, the line and the way back", () => {
    render(<PhoneProvider value><WaitingPanel stage="sending" destination="copy" waitingMs={0} cut={null} slow onCancel={() => {}} onBack={() => {}} /></PhoneProvider>);
    expect(screen.getByText(strings.working.slow)).toBeTruthy();
    expect(screen.getByRole("button", { name: strings.errors.back })).toBeTruthy();
  });

  test("what a screen reader is told: for a slow Share, no \"taking longer than usual\"; for a slow Copy, still", () => {
    const view = { finishing: false, slowTake: false };
    const sending = (destination: Destination): SessionState => ({ ...initialSession({ preset: "message", noticeSeen: true }), stage: "sending", destination, slow: true });
    expect(announcement(sending("share"), view)).toBe(strings.working.share);
    expect(announcement(sending("copy"), view)).toBe(`${strings.working.copy}. ${strings.working.slow}`);
  });

  test("before it is slow, Share shows neither", () => {
    render(<PhoneProvider value><WaitingPanel stage="sending" destination="share" waitingMs={0} cut={null} onCancel={() => {}} onBack={() => {}} /></PhoneProvider>);
    expect(screen.queryByText(strings.working.slow)).toBeNull();
    expect(screen.queryByRole("button", { name: strings.errors.back })).toBeNull();
  });
});
