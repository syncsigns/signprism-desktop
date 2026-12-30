import type { VoicemailSent } from "@signtype/core";
import { expect, test, vi } from "vitest";
import { leaveVoicemail, type VoicemailRequest } from "./voicemail";

const ID = "00000000-0000-4000-8000-000000000001";
const SENT: VoicemailSent = { ok: true, id: "11111111-2222-4333-8444-555555555555", status: "sending", reason: null, callerId: "account" };

test("the numbers are checked here (normalizePhone) and go whole, with the message's id and nothing else", async () => {
  const send = vi.fn<(request: VoicemailRequest) => Promise<VoicemailSent>>(async () => SENT);
  expect(await leaveVoicemail(send, ID, { phone: "(416) 555-0142", videophone: "+1 212 555 0134" })).toEqual(SENT);
  expect(await leaveVoicemail(send, ID, { phone: "416.555.0142", videophone: null })).toEqual(SENT);
  expect(send.mock.calls).toEqual([[{ messageId: ID, phone: "4165550142", videophone: "2125550134" }], [{ messageId: ID, phone: "4165550142", videophone: null }]]);
});

test("a number that is not whole is refused here, and nothing is sent", async () => {
  const send = vi.fn<(request: VoicemailRequest) => Promise<VoicemailSent>>(async () => SENT);
  expect(await leaveVoicemail(send, ID, { phone: "416 555 014", videophone: null })).toEqual({ ok: false, why: "bad_phone" });
  expect(await leaveVoicemail(send, ID, { phone: "4165550142", videophone: "212 555" })).toEqual({ ok: false, why: "bad_videophone" });
  expect(await leaveVoicemail(send, ID, { phone: "4165550142", videophone: "" })).toEqual({ ok: false, why: "bad_videophone" });
  expect(send).not.toHaveBeenCalled();
});

test("a send that throws is told as not known whether it went, never as sent or as not sent", async () => {
  const send = vi.fn<(request: VoicemailRequest) => Promise<VoicemailSent>>(async () => {
    throw new Error("not a voicemail");
  });
  expect(await leaveVoicemail(send, ID, { phone: "4165550142", videophone: null })).toEqual({ ok: false, why: "unknown" });
});
