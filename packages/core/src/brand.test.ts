import { describe, expect, test } from "vitest";
import { DEFAULT_BRAND, brandFrom } from "./brand";

describe("brandFrom", () => {
  test("uses the working values when nothing is set", () => {
    expect(brandFrom({})).toEqual({
      name: "SignPrism",
      attribution: "by SyncSigns",
      address: "signprism.app",
      scheme: "signprism",
      demoVideo: "",
      macDownload: "",
      windowsDownload: "",
    });
    expect(brandFrom({})).toEqual(DEFAULT_BRAND);
  });

  test("reads the name, attribution and address from STT_NAME, STT_ATTRIBUTION and STT_ADDRESS", () => {
    expect(
      brandFrom({ STT_NAME: "Handsy", STT_ATTRIBUTION: "from Us", STT_ADDRESS: "handsy.example" }),
    ).toEqual({ name: "Handsy", attribution: "from Us", address: "handsy.example", scheme: "signprism", demoVideo: "", macDownload: "", windowsDownload: "" });
  });

  test("reads the demo video's address from STT_DEMO_VIDEO", () => {
    expect(brandFrom({ STT_DEMO_VIDEO: "https://handsy.example/demo.mp4" }).demoVideo).toBe("https://handsy.example/demo.mp4");
  });

  test("reads the installers' addresses from STT_MAC_DOWNLOAD and STT_WINDOWS_DOWNLOAD", () => {
    const read = brandFrom({ STT_MAC_DOWNLOAD: " https://files.example/SignPrism.dmg ", STT_WINDOWS_DOWNLOAD: "https://files.example/SignPrism%20Setup.exe" });
    expect(read.macDownload).toBe("https://files.example/SignPrism.dmg");
    expect(read.windowsDownload).toBe("https://files.example/SignPrism%20Setup.exe");
  });

  test("an installer's address that is not https is treated as not set", () => {
    for (const value of ["http://files.example/a.dmg", "files.example/a.dmg", "javascript:alert(1)", "ftp://files.example/a.dmg", "https://", "not a url", "//files.example/a.dmg"]) {
      const read = brandFrom({ STT_MAC_DOWNLOAD: value, STT_WINDOWS_DOWNLOAD: value });
      expect(read.macDownload, value).toBe("");
      expect(read.windowsDownload, value).toBe("");
    }
  });

  test("an installer's address with a user name or password in it is treated as not set", () => {
    for (const value of ["https://someone@files.example/a.dmg", "https://someone:secret@files.example/a.dmg", "https://:secret@files.example/a.dmg"]) {
      const read = brandFrom({ STT_MAC_DOWNLOAD: value, STT_WINDOWS_DOWNLOAD: value });
      expect(read.macDownload, value).toBe("");
      expect(read.windowsDownload, value).toBe("");
    }
  });

  test("an empty or blank setting falls back to the working value", () => {
    expect(brandFrom({ STT_NAME: "", STT_ADDRESS: "   " })).toEqual(DEFAULT_BRAND);
  });
});
