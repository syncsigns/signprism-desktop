import { expect, test, vi } from "vitest";
import { MAX_MAILTO_LENGTH } from "@signtype/core";
import { sendTo } from "./destinations";
import type { SendDeps } from "./destinations";

function deps(over: Partial<SendDeps> = {}) {
  const calls: string[] = [];
  const d: SendDeps = {
    type: vi.fn(async (english: string) => {
      calls.push(`type:${english}`);
      return { ok: true } as const;
    }),
    openExternal: vi.fn(async (url: string) => void calls.push(`open:${url}`)),
    leave: vi.fn(async (english: string) => void calls.push(`clipboard:${english}`)),
    choosePost: vi.fn(async () => null),
    ...over,
  };
  return { d, calls };
}

const FRONT = { name: "Mail", pid: 42 };

test("sendTo type types at the cursor, with the app it goes to", async () => {
  const { d } = deps();
  expect(await sendTo(d, "type", "Hi.", FRONT, null)).toEqual({ ok: true });
  expect(d.type).toHaveBeenCalledWith("Hi.", FRONT);
});

test("sendTo email opens a mailto and never a send action", async () => {
  const { d, calls } = deps();
  expect(await sendTo(d, "email", "See you Friday.", FRONT, "Friday")).toEqual({ ok: true });
  expect(calls).toEqual(["open:mailto:?subject=Friday&body=See%20you%20Friday."]);
  expect(d.type).not.toHaveBeenCalled();
  expect(d.choosePost).not.toHaveBeenCalled();
});

test("too_long copies the English and says so, and opens an empty draft with the subject", async () => {
  const { d, calls } = deps();
  const long = "word ".repeat(MAX_MAILTO_LENGTH);
  expect(await sendTo(d, "email", long, FRONT, "Notes")).toEqual({ ok: false, onClipboard: true, reason: "too_long" });
  // The English is on the clipboard before the draft opens.
  expect(calls).toEqual([`clipboard:${long}`, "open:mailto:?subject=Notes"]);
});

test("when no mail app opens, the English is left on the clipboard", async () => {
  const { d, calls } = deps({ openExternal: vi.fn(async () => Promise.reject(new Error("no handler"))) });
  expect(await sendTo(d, "email", "Hi.", FRONT, null)).toEqual({ ok: false, onClipboard: true, reason: "not_opened" });
  expect(calls).toEqual(["clipboard:Hi."]);
});

test("sendTo post opens a compose address or the share menu; nothing is published by the app", async () => {
  // The person picks a network: its compose window opens with the English filled in. Posting is theirs to do.
  const picked = deps({ choosePost: vi.fn(async (_e: string, links: { url: string }[]) => ({ kind: "link" as const, url: links[1]!.url })) });
  expect(await sendTo(picked.d, "post", "Big news.", FRONT, null)).toEqual({ ok: true });
  expect(picked.calls).toEqual(["open:https://bsky.app/intent/compose?text=Big%20news."]);

  // The system share menu (on a Mac): the system and the person take it from there.
  const shared = deps({ choosePost: vi.fn(async () => ({ kind: "shared" as const })) });
  expect(await sendTo(shared.d, "post", "Big news.", FRONT, null)).toEqual({ ok: true });
  expect(shared.calls).toEqual([]);

  // The menu closed with nothing picked: the English is kept on the clipboard, and nothing opens.
  const closed = deps();
  expect(await sendTo(closed.d, "post", "Big news.", FRONT, null)).toEqual({ ok: false, onClipboard: true, reason: "closed" });
  expect(closed.calls).toEqual(["clipboard:Big news."]);
});

test("an address that is not one of the compose windows is never opened", async () => {
  const { d, calls } = deps({ choosePost: vi.fn(async () => ({ kind: "link" as const, url: "https://evil.example/?q=x" })) });
  expect(await sendTo(d, "post", "Big news.", FRONT, null)).toEqual({ ok: false, onClipboard: true, reason: "closed" });
  expect(calls).toEqual(["clipboard:Big news."]);
});

test("a video message's link is typed at the cursor as English is, into the app it goes to", async () => {
  const { d, calls } = deps();
  expect(await sendTo(d, "video", "https://signprism.app/m/AAAAAAAAAAAAAAAAAAAAAA", FRONT, null)).toEqual({ ok: true });
  expect(d.type).toHaveBeenCalledWith("https://signprism.app/m/AAAAAAAAAAAAAAAAAAAAAA", FRONT);
  expect(calls).toEqual(["type:https://signprism.app/m/AAAAAAAAAAAAAAAAAAAAAA"]);
});
