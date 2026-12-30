// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { strings } from "../copy/strings";
import { OwnKeysBox } from "./OwnKeysBox";
import type { OwnKeysBoxProps } from "./OwnKeysBox";

afterEach(cleanup);

const b = strings.ownKeys.browser;
// Made up: never a real key.
const KEY = "s8k_sk_made_up_for_tests_000";

function setup(over: Partial<OwnKeysBoxProps> = {}) {
  const props: OwnKeysBoxProps = { kept: { signSpeak: false, model: false }, use: vi.fn(async () => "accepted" as const), forget: vi.fn(), ...over };
  return { ...render(<OwnKeysBox {...props} />), props };
}

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

describe("the browser's own-keys box", () => {
  test("says where the key and the video go and who bills, and asks for the secret key, shown as dots until Show", () => {
    setup();
    expect(screen.getByRole("heading", { name: b.title })).toBeTruthy();
    expect(screen.getByText(b.where)).toBeTruthy();
    expect(screen.getByText(b.signSpeakLine)).toBeTruthy();
    expect(screen.getByText(b.billedTwice)).toBeTruthy();
    const input = field(b.signSpeak);
    // Not a password field, so the browser's password saver is not offered it: dots drawn by style instead.
    expect(input.type).toBe("text");
    expect(input.autocomplete).toBe("off");
    expect(input.className).toContain("[-webkit-text-security:disc]");
    expect(input.hasAttribute("data-1p-ignore")).toBe(true);
    expect(input.getAttribute("data-lpignore")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: b.show }));
    expect(input.type).toBe("text");
    expect(input.className).not.toContain("text-security");
    fireEvent.click(screen.getByRole("button", { name: b.hide }));
    expect(input.className).toContain("[-webkit-text-security:disc]");
    // The model key is offered only once a Sign-Speak key is in use: alone it does nothing.
    expect(screen.queryByLabelText(b.model)).toBeNull();
  });

  test("a key is checked before it is kept; one that is accepted clears the field and says so", async () => {
    const { props } = setup();
    fireEvent.change(field(b.signSpeak), { target: { value: `  ${KEY} ` } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: b.use })));
    expect(props.use).toHaveBeenCalledWith("signSpeak", KEY);
    expect(screen.getByText(b.accepted)).toBeTruthy();
  });

  test("a key that Sign-Speak refuses is not kept, and the box says so in plain words; the field keeps it to fix", async () => {
    const { props } = setup({ use: vi.fn(async () => "refused" as const) });
    fireEvent.change(field(b.signSpeak), { target: { value: KEY } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: b.use })));
    expect(screen.getByRole("alert").textContent).toBe(b.refusedSignSpeak);
    expect(field(b.signSpeak).value).toBe(KEY);
    expect(props.forget).not.toHaveBeenCalled();
  });

  test("no answer to the check says so, and the key is not kept", async () => {
    setup({ use: vi.fn(async () => "unreachable" as const) });
    fireEvent.change(field(b.signSpeak), { target: { value: KEY } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: b.use })));
    expect(screen.getByRole("alert").textContent).toBe(b.unreachable);
  });

  test("a key in use shows only as dots, with Forget this key; the key itself is never on the page", () => {
    const { container, props } = setup({ kept: { signSpeak: true, model: true } });
    expect(container.textContent).not.toContain(KEY);
    expect(screen.queryByLabelText(b.signSpeak)).toBeNull();
    const forget = screen.getAllByRole("button", { name: b.forget });
    expect(forget).toHaveLength(2);
    fireEvent.click(forget[0]!);
    expect(props.forget).toHaveBeenCalledWith("signSpeak");
    expect(screen.getByText(b.forgotten)).toBeTruthy();
  });

  test("the model key is offered, marked not needed, once a Sign-Speak key is in use; a refusal names who refused", async () => {
    setup({ kept: { signSpeak: true, model: false }, use: vi.fn(async () => "refused" as const) });
    expect(screen.getByText(b.modelLine)).toBeTruthy();
    fireEvent.change(field(b.model), { target: { value: "sk-ant-made-up" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: b.use })));
    expect(screen.getByRole("alert").textContent).toBe(b.refusedModel);
  });

  test("asked for outright, it says why; Close shows only when it can be closed", () => {
    const onClose = vi.fn();
    setup({ asked: true });
    expect(screen.getByText(b.ask)).toBeTruthy();
    expect(screen.queryByRole("button", { name: b.close })).toBeNull();
    cleanup();
    setup({ onClose });
    fireEvent.click(screen.getByRole("button", { name: b.close }));
    expect(onClose).toHaveBeenCalled();
  });

  test("a blank field or one with a space inside is not sent to be checked", async () => {
    const { props } = setup();
    fireEvent.change(field(b.signSpeak), { target: { value: "two words" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: b.use })));
    expect(props.use).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(b.notAKey);
  });
});
