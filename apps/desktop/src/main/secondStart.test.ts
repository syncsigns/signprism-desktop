import { describe, expect, it, vi } from "vitest";
import { secondStart } from "./secondStart";

describe("the app started while it is already running", () => {
  it("with no link, opens settings: on Windows the tray icon is often hidden, and this is the way back", () => {
    const to = { link: vi.fn(), settings: vi.fn() };
    secondStart(["C:\\Program Files\\SignPrism\\SignPrism.exe"], "signprism", to);
    expect(to.settings).toHaveBeenCalledOnce();
    expect(to.link).not.toHaveBeenCalled();
  });

  it("with an invitation's link, shows the link's question instead", () => {
    const to = { link: vi.fn(), settings: vi.fn() };
    secondStart(["SignPrism.exe", "signprism://claim?code=ABCD-EFGH"], "signprism", to);
    expect(to.link).toHaveBeenCalledExactlyOnceWith("signprism://claim?code=ABCD-EFGH");
    expect(to.settings).not.toHaveBeenCalled();
  });

  it("a link that is not ours is not a link: settings opens", () => {
    const to = { link: vi.fn(), settings: vi.fn() };
    secondStart(["SignPrism.exe", "https://example.com/claim?code=ABCD-EFGH"], "signprism", to);
    expect(to.link).not.toHaveBeenCalled();
    expect(to.settings).toHaveBeenCalledOnce();
  });
});
