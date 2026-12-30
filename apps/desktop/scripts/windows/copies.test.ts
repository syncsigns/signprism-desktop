import { describe, expect, test } from "vitest";
import { mainCopies } from "./copies";

const EXE = `"C:\\Users\\runneradmin\\AppData\\Local\\Programs\\SignPrism\\SignPrism.exe"`;
const child = (pid: number, parent: number, type: string) => ({ pid, parent, line: `${EXE} --type=${type} --lang=en-US` });

describe("which SignPrism processes are copies of the app", () => {
  // Windows run 50951774424 (2026-12-21), "a second start leaves one copy": the second copy (7904) had quit, and one
  // process of its own (7124) was still leaving, its command line unreadable.
  const run50951774424 = [
    { pid: 8752, parent: 6448, line: EXE },
    child(4956, 8752, "utility"),
    child(4944, 8752, "gpu-process"),
    child(4712, 8752, "renderer"),
    child(8976, 8752, "renderer"),
    child(8676, 8752, "renderer"),
    child(8656, 8752, "renderer"),
    { pid: 7124, parent: 7904, line: "" },
  ];

  test("a process of the leaving second copy, its command line unreadable, is not a copy: one copy, the first", () => {
    expect(mainCopies(run50951774424, { ours: [7904] })).toEqual([8752]);
  });

  test("without knowing 7904 was a copy of ours, the unreadable one still counts: nothing is waved through", () => {
    expect(mainCopies(run50951774424)).toEqual([8752, 7124]);
  });

  test("an unreadable one whose parent is a SignPrism process in the same look is that process's own, not a copy", () => {
    expect(mainCopies([{ pid: 8752, parent: 6448, line: EXE }, { pid: 3000, parent: 8752, line: "" }])).toEqual([8752]);
  });

  test("a second copy really left: a readable command line with no --type=, whatever its parent, is a copy", () => {
    const left = [...run50951774424.slice(0, 7), { pid: 7904, parent: 6448, line: EXE }];
    expect(mainCopies(left, { ours: [7904] })).toEqual([8752, 7904]);
    // Started by the first copy (a relaunch), with a readable line: still a copy.
    expect(mainCopies([...run50951774424.slice(0, 7), { pid: 5000, parent: 8752, line: EXE }], { ours: [7904] })).toEqual([8752, 5000]);
  });

  test("an unreadable one whose parent is no SignPrism process (started from outside) is a copy", () => {
    expect(mainCopies([{ pid: 8752, parent: 6448, line: EXE }, { pid: 9000, parent: 6448, line: "" }], { ours: [7904] })).toEqual([8752, 9000]);
  });

  test("helpers (--type=) are never copies, and none at all is none", () => {
    expect(mainCopies([child(1, 2, "renderer")])).toEqual([]);
    expect(mainCopies([])).toEqual([]);
  });
});
