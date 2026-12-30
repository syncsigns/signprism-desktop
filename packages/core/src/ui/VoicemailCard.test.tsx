// @vitest-environment jsdom
// The voicemail card: what it shows before Send and after, that nothing goes before Send and one press sends once, and
// that every control in it is declared at least 44 px tall (the drawn size is measured in Chromium:
// scripts/a11y/targets.browser.test.ts).
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { strings } from "../copy/strings";
import type { Videophone, VoicemailSent, VoicemailStatus } from "../types";
import { videophoneLine } from "../voicemail/videophone";
import { VoicemailCard } from "./VoicemailCard";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const t = strings.voicemail;
const ENGLISH = "Hello. See you on Tuesday.";
const SENT: VoicemailSent = { ok: true, id: "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", status: "sending", reason: null, callerId: "account" };

/** The card with its videophone number kept as a page would keep it; `remembered` is what the page was told. */
function Card(o: { leave?: (input: { phone: string; videophone: string | null }) => Promise<VoicemailSent>; status?: (id: string) => Promise<VoicemailStatus | null>; start?: Videophone; remembered?: Videophone[]; startOpen?: boolean }) {
  const [videophone, setVideophone] = useState<Videophone>(o.start ?? { on: false, number: "" });
  return (
    <VoicemailCard
      english={ENGLISH}
      leave={o.leave ?? (async () => SENT)}
      status={o.status ?? (async () => null)}
      videophone={videophone}
      onVideophone={(v) => {
        o.remembered?.push(v);
        setVideophone(v);
      }}
      startOpen={o.startOpen ?? true}
      askEveryMs={1000}
    />
  );
}

const sendButton = () => screen.queryByRole("button", { name: new RegExp(`^(${t.send}|${t.sending})$`) });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

/** The height a Tailwind min-h class declares, in px (min-h-11, min-h-12); 0 with none. */
function heightOf(el: Element): number {
  for (const c of el.className.split(/\s+/)) {
    const m = /^min-h-(?:(\d+)|\[(\d+)px\])$/.exec(c);
    if (m) return m[1] ? Number(m[1]) * 4 : Number(m[2]);
  }
  return 0;
}

describe("the voicemail card", () => {
  test("closed, it is one button that opens it; open, it shows the English and the line about the outside service", () => {
    render(<Card startOpen={false} />);
    expect(screen.queryByRole("region")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t.open }));
    expect(screen.getByRole("heading", { name: t.title })).toBe(document.activeElement);
    expect(screen.getByText(ENGLISH)).toBeTruthy();
    expect(screen.getByText(t.outside)).toBeTruthy();
    expect(screen.getByLabelText(t.phone).getAttribute("type")).toBe("tel");
    fireEvent.click(screen.getByRole("button", { name: t.close }));
    expect(screen.getByRole("button", { name: t.open })).toBeTruthy();
  });

  test("the videophone line is off until the signer turns it on, and then shown word for word before Send", () => {
    const remembered: Videophone[] = [];
    render(<Card remembered={remembered} />);
    const toggle = screen.getByRole("switch", { name: t.videophone.add });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByLabelText(t.videophone.field)).toBeNull();
    expect(document.querySelector("[data-voicemail-line]")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true");
    type(t.videophone.field, "(212) 555-0134");
    // The page is told each change, to remember them on this device.
    expect(remembered).toEqual([{ on: true, number: "" }, { on: true, number: "(212) 555-0134" }]);
    const line = document.querySelector("[data-voicemail-line]")!;
    expect(line.textContent).toContain(videophoneLine("2125550134").shown);
    expect(line.textContent).toContain("You can call me back at 212-555-0134. That is my videophone number, so an interpreter will be on the call with us.");
    // The card tells the signer the number is given twice.
    expect(line.textContent).toContain(t.videophone.twice);
    // Above Send, in the order a reader meets them.
    type(t.phone, "416 555 0142");
    expect(line.compareDocumentPosition(sendButton()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Remembered from before: on, with the number.
    cleanup();
    render(<Card start={{ on: true, number: "212-555-0134" }} />);
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true");
    expect((screen.getByLabelText(t.videophone.field) as HTMLInputElement).value).toBe("212-555-0134");
  });

  test("an incomplete videophone number blocks Send and says why", () => {
    const leave = vi.fn(async () => SENT);
    render(<Card leave={leave} />);
    // No number yet: Send waits, and says for what.
    expect((sendButton() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(t.blocked.phone)).toBeTruthy();
    type(t.phone, "416 555 01");
    expect((sendButton() as HTMLButtonElement).disabled).toBe(true);
    type(t.phone, "416 555 0142");
    expect((sendButton() as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("switch"));
    type(t.videophone.field, "212 555 01");
    const send = sendButton() as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    const why = screen.getByText(t.blocked.videophone);
    expect(send.getAttribute("aria-describedby")).toBe(why.id);
    // No line is shown for a number that is not whole.
    expect(document.querySelector("[data-voicemail-line]")).toBeNull();
    fireEvent.click(send);
    // The same as the number it goes to: blocked too.
    type(t.videophone.field, "+1 416 555 0142");
    expect((sendButton() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(t.blocked.same)).toBeTruthy();
    type(t.videophone.field, "212 555 0134");
    expect((sendButton() as HTMLButtonElement).disabled).toBe(false);
    // Turned off, an incomplete number blocks nothing.
    type(t.videophone.field, "212");
    fireEvent.click(screen.getByRole("switch"));
    expect((sendButton() as HTMLButtonElement).disabled).toBe(false);
    expect(leave).not.toHaveBeenCalled();
  });

  test("nothing is sent before Send is pressed", async () => {
    const leave = vi.fn(async () => SENT);
    const status = vi.fn(async () => null);
    render(<Card leave={leave} status={status} />);
    type(t.phone, "416 555 0142");
    fireEvent.keyDown(screen.getByLabelText(t.phone), { key: "Enter" });
    fireEvent.click(screen.getByRole("switch"));
    type(t.videophone.field, "212 555 0134");
    fireEvent.keyDown(screen.getByLabelText(t.videophone.field), { key: "Enter" });
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.click(screen.getByRole("switch"));
    await act(async () => {});
    expect(leave).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
    // Pressed: the numbers only, as typed; the server checks them again.
    await act(async () => fireEvent.click(sendButton()!));
    expect(leave).toHaveBeenCalledTimes(1);
    expect(leave).toHaveBeenCalledWith({ phone: "416 555 0142", videophone: "212 555 0134" });
  });

  test("one press sends once, and after it the card says how it went, as the service answered, and which caller it asked for", async () => {
    vi.useFakeTimers();
    let answer!: (v: VoicemailSent) => void;
    const leave = vi.fn(() => new Promise<VoicemailSent>((resolve) => (answer = resolve)));
    const states: VoicemailStatus[] = [{ status: "sending", reason: null }, { status: "failed", reason: "voicemail_full" }];
    const status = vi.fn(async () => states.shift() ?? null);
    render(<Card leave={leave} status={status} start={{ on: true, number: "212-555-0134" }} />);
    type(t.phone, "416 555 0142");
    const send = sendButton()!;
    fireEvent.click(send);
    fireEvent.click(send);
    fireEvent.click(send);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: t.sending }).hasAttribute("disabled")).toBe(true);
    await act(async () => answer({ ...SENT, callerId: "videophone" }));
    expect(leave).toHaveBeenCalledTimes(1);
    expect(sendButton()).toBeNull();
    expect(screen.getByRole("status").textContent).toContain(t.state.sending);
    expect(screen.getByRole("status").textContent).toContain(t.callerId.videophone("212-555-0134"));
    // The numbers cannot be changed after it went.
    expect((screen.getByLabelText(t.phone) as HTMLInputElement).disabled).toBe(true);
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByRole("status").textContent).toContain(t.state.sending);
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByRole("status").textContent).toContain(`${t.state.failed} ${t.reasons.voicemail_full}`);
    // Final: no more asking.
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(status).toHaveBeenCalledTimes(2);
  });

  test("a refused caller ID, the account's number, delivered, and a reason the app does not know", async () => {
    const shows = async (sent: VoicemailSent, start?: Videophone) => {
      cleanup();
      render(<Card leave={async () => sent} start={start} />);
      type(t.phone, "416 555 0142");
      await act(async () => fireEvent.click(sendButton()!));
      return screen.getByRole("status").textContent;
    };
    expect(await shows({ ...SENT, callerId: "refused" }, { on: true, number: "212 555 0134" })).toContain(t.callerId.refused);
    expect(await shows(SENT)).toContain(t.callerId.account);
    expect(await shows({ ...SENT, status: "delivered" })).toContain(t.state.delivered);
    expect(await shows({ ...SENT, status: "failed", reason: null })).toContain(t.reasons.unknown);
  });

  test("refused before anything went, it can be pressed again; with no answer, it is never sent again", async () => {
    const answers: VoicemailSent[] = [{ ok: false, why: "same_number" }, SENT];
    const leave = vi.fn(async () => answers.shift()!);
    render(<Card leave={leave} />);
    type(t.phone, "617 555 0100");
    await act(async () => fireEvent.click(sendButton()!));
    expect(screen.getByRole("alert").textContent).toContain(t.refused.same_number);
    type(t.phone, "416 555 0142");
    await act(async () => fireEvent.click(sendButton()!));
    expect(leave).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("status")).toBeTruthy();

    cleanup();
    const unknown = vi.fn(async (): Promise<VoicemailSent> => ({ ok: false, why: "unknown" }));
    render(<Card leave={unknown} />);
    type(t.phone, "416 555 0142");
    await act(async () => fireEvent.click(sendButton()!));
    expect(screen.getByRole("alert").textContent).toContain(t.refused.unknown);
    expect(sendButton()).toBeNull();
    expect((screen.getByLabelText(t.phone) as HTMLInputElement).disabled).toBe(true);
    expect(unknown).toHaveBeenCalledTimes(1);
  });

  test("every control declares a height of 44 or more, and has a name", () => {
    render(<Card start={{ on: true, number: "212 555 0134" }} />);
    type(t.phone, "416 555 0142");
    const controls = [...screen.getAllByRole("button"), screen.getByRole("switch"), screen.getByLabelText(t.phone), screen.getByLabelText(t.videophone.field)];
    expect(controls.length).toBeGreaterThanOrEqual(5);
    for (const el of controls) expect(heightOf(el), el.outerHTML).toBeGreaterThanOrEqual(44);
    for (const el of screen.getAllByRole("button")) expect(el.textContent?.trim()).not.toBe("");
  });
});
