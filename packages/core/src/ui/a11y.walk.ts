// What the accessibility tests walk with: every source file of a part of the app, and its JSX read as a tree, so that a
// rule is held over every component there is and not over a list somebody keeps. Test support only: it reads source
// with the TypeScript compiler, and the app never imports it.
import fs from "node:fs";
import path from "node:path";
import * as ts from "typescript";

const SKIP_DIRS = new Set(["node_modules", "dist", "out", "release", ".next", "e2e", "build", "scripts", "test", "assets", "resources"]);
const isTest = (name: string) => /\.(test|spec)\.[tj]sx?$/.test(name) || /\.browser\.test\./.test(name);

/** Every `.ts`, `.tsx` and `.css` file under `dir` that ships (no tests, no build output), as absolute paths. */
export function sourceFiles(dir: string, extensions: readonly string[] = [".ts", ".tsx", ".css"]): string[] {
  const found: string[] = [];
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(path.join(current, entry.name));
      } else if (extensions.includes(path.extname(entry.name)) && !isTest(entry.name) && !entry.name.endsWith(".d.ts")) {
        found.push(path.join(current, entry.name));
      }
    }
  };
  walk(dir);
  return found.sort();
}

/** One JSX element: its tag, what its attributes say, whether any is spread in, and whether it has words inside. */
export interface JsxEl {
  file: string;
  line: number;
  tag: string;
  /** Attribute name to its text when it is a plain string, or `true` for a bare attribute, or `"{...}"` for an expression. */
  attrs: Map<string, string>;
  spread: boolean;
  /** Words (text, or an expression that is not an icon) inside the element or its children, outside anything aria-hidden. */
  hasWords: boolean;
  /** Inside a <label> or a <Label>, so the label names it. */
  inLabel: boolean;
}

const ICON_TAGS = new Set(["Icon", "AppMark", "Kbd"]);

function attrText(attr: ts.JsxAttribute): string {
  const init = attr.initializer;
  if (!init) return "true";
  if (ts.isStringLiteral(init)) return init.text;
  if (ts.isJsxExpression(init) && init.expression && (ts.isStringLiteral(init.expression) || ts.isNoSubstitutionTemplateLiteral(init.expression))) return init.expression.text;
  // {true} and {false} as written; any other expression is not known here.
  if (ts.isJsxExpression(init) && init.expression?.kind === ts.SyntaxKind.TrueKeyword) return "true";
  if (ts.isJsxExpression(init) && init.expression?.kind === ts.SyntaxKind.FalseKeyword) return "false";
  return "{...}";
}

function tagName(name: ts.JsxTagNameExpression, source: ts.SourceFile): string {
  return name.getText(source);
}

function attributesOf(opening: ts.JsxOpeningLikeElement): { attrs: Map<string, string>; spread: boolean } {
  const attrs = new Map<string, string>();
  let spread = false;
  for (const prop of opening.attributes.properties) {
    if (ts.isJsxSpreadAttribute(prop)) spread = true;
    else attrs.set(prop.name.getText(), attrText(prop));
  }
  return { attrs, spread };
}

/** Whether an element's children carry words: text, or an expression ({strings.x}, {label}) that is not an icon. */
function wordsIn(node: ts.JsxElement | ts.JsxFragment, source: ts.SourceFile): boolean {
  for (const child of node.children) {
    if (ts.isJsxText(child)) {
      if (child.text.trim() !== "") return true;
    } else if (ts.isJsxExpression(child)) {
      if (child.expression) return true;
    } else if (ts.isJsxElement(child)) {
      const opening = child.openingElement;
      const name = tagName(opening.tagName, source);
      if (ICON_TAGS.has(name)) continue;
      const { attrs } = attributesOf(opening);
      if (attrs.get("aria-hidden") === "true") continue;
      if (wordsIn(child, source)) return true;
    } else if (ts.isJsxFragment(child)) {
      if (wordsIn(child, source)) return true;
    } else if (ts.isJsxSelfClosingElement(child)) {
      // A component of the page (<Summary item={item} />) carries its own words; one named for a picture does not.
      const name = tagName(child.tagName, source);
      if (/^[A-Z]/.test(name) && !ICON_TAGS.has(name) && !/(Icon|Mark|Glyph|Arrow|Chevron|Dot|Spinner)$/.test(name) && attributesOf(child).attrs.get("aria-hidden") !== "true") return true;
    }
  }
  return false;
}

/** Every JSX element in a `.tsx` file. */
export function elementsOf(file: string): JsxEl[] {
  const text = fs.readFileSync(file, "utf8");
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
  const found: JsxEl[] = [];
  const visit = (node: ts.Node, labelled = false) => {
    let inside = labelled;
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node;
      const { attrs, spread } = attributesOf(opening);
      found.push({
        file,
        line: source.getLineAndCharacterOfPosition(opening.getStart(source)).line + 1,
        tag: tagName(opening.tagName, source),
        attrs,
        spread,
        hasWords: ts.isJsxElement(node) ? wordsIn(node, source) : false,
        inLabel: labelled,
      });
      if (ts.isJsxElement(node) && /^(label|Label)$/.test(tagName(node.openingElement.tagName, source))) inside = true;
    }
    ts.forEachChild(node, (child) => visit(child, inside));
  };
  visit(source);
  return found;
}

/** A call or reference anywhere in a file that `test` picks (`.play(`, `new Audio(`, `AudioContext`...), as `file:line text`. */
export function mentions(file: string, test: (node: ts.Node, source: ts.SourceFile) => boolean): string[] {
  const text = fs.readFileSync(file, "utf8");
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (test(node, source)) found.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1} ${node.getText(source).split(/\r?\n/)[0]!.slice(0, 80)}`);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** A text size written in pixels, as `file:line text`: a Tailwind `text-[13px]`, a CSS `font-size: 13px`, a `fontSize: 13`. */
export function pixelTextSizes(file: string): string[] {
  const found: string[] = [];
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  const patterns = [/text-\[\s*-?[\d.]+px\s*\]/g, /font-size\s*:\s*-?[\d.]+px/g, /fontSize\s*:\s*["']?-?[\d.]+(px)?["']?\s*[,}]/g, /\bfont\s*:\s*[^;"']*\b[\d.]+px/g];
  lines.forEach((line, i) => {
    // A line that says it is a comment is not a size.
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
    for (const pattern of patterns) for (const match of line.match(pattern) ?? []) found.push(`${file}:${i + 1} ${match}`);
  });
  return found;
}

/** What a screen reader says for an element: aria-label, aria-labelledby, then its words, without what is aria-hidden. */
export function accessibleName(el: HTMLElement): string {
  const label = el.getAttribute("aria-label")?.trim();
  if (label) return label;
  const by = el.getAttribute("aria-labelledby");
  if (by) {
    const text = by
      .split(/\s+/)
      .map((id) => el.ownerDocument.getElementById(id))
      .map((n) => (n ? words(n) : ""))
      .join(" ")
      .trim();
    if (text) return text;
  }
  if (el instanceof HTMLInputElement && el.id) {
    const forLabel = el.ownerDocument.querySelector(`label[for="${el.id}"]`);
    if (forLabel) return words(forLabel as HTMLElement);
  }
  const closest = el.closest("label");
  if (closest && (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) return words(closest);
  return words(el) || el.getAttribute("title")?.trim() || "";
}

function words(el: Element | HTMLElement): string {
  const node = el as HTMLElement;
  if (node.getAttribute?.("aria-hidden") === "true") return "";
  let out = "";
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) out += child.textContent ?? "";
    else if (child.nodeType === 1) {
      const c = child as HTMLElement;
      if (c.tagName.toLowerCase() === "img") out += ` ${c.getAttribute("alt") ?? ""} `;
      else out += ` ${words(c)} `;
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * What in a file makes or plays sound: an <audio> (in markup or made with createElement), a <video> that is not muted
 * for sure (`muted`, or `muted={true}`; `muted={false}` or any other expression is not) or has controls (they carry a
 * volume), a `new Audio`, an audio context, the browser's speech, audio asked of the camera, or a play() in a file that
 * never mutes anything.
 */
export function soundIn(file: string): string[] {
  const found: string[] = [];
  const text = fs.readFileSync(file, "utf8");
  if (file.endsWith(".tsx")) {
    for (const el of elementsOf(file)) {
      if (el.tag === "audio") found.push(`${file}:${el.line} <audio>`);
      if (el.tag === "video" && el.attrs.get("muted") !== "true") found.push(`${file}:${el.line} <video> without muted`);
      if (el.tag === "video" && el.attrs.has("controls")) found.push(`${file}:${el.line} <video controls>, whose controls carry a volume`);
    }
  }
  found.push(
    ...mentions(file, (node, source) => {
      if (ts.isNewExpression(node) && /^Audio$/.test(node.expression.getText(source))) return true;
      if (ts.isIdentifier(node) && /^(webkit)?(Offline)?AudioContext$/.test(node.text)) return true;
      // The browser's own speech.
      if (ts.isIdentifier(node) && /^(speechSynthesis|SpeechSynthesisUtterance)$/.test(node.text)) return true;
      // document.createElement("audio").
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "createElement") {
        const [first] = node.arguments;
        if (first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)) && first.text.toLowerCase() === "audio") return true;
      }
      // audio: true, or constraints that ask for it: the camera is never opened with sound.
      if (ts.isPropertyAssignment(node) && node.name.getText(source) === "audio" && node.initializer.kind !== ts.SyntaxKind.FalseKeyword) return true;
      return false;
    }),
  );
  const plays = mentions(file, (node) => ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "play");
  if (plays.length > 0 && !/muted/.test(text)) found.push(...plays.map((p) => `${p} (a play() in a file that never mutes)`));
  return found;
}

/**
 * Where sound is allowed. The one place the app makes it is the player for a message's spoken version, made for hearing
 * recipients (Player.tsx, with start.ts, which starts its muted pictures; SpokenAlone.tsx, for a message without video,
 * played only on a press), and the page where a hearing checker listens to
 * a voice's sample before it is offered. The third is not the app's sound: the entry's own demo video, a file the maker
 * of the entry chooses, shown with its own controls and played only on a press.
 */
const SOUND_ALLOWED = [/m\/\[slug\]\/(Player\.tsx|start\.ts|SpokenAlone\.tsx)$/, /admin\/voices\/page\.tsx$/, /app\/full\/page\.tsx$/];
export const allowsSound = (file: string) => SOUND_ALLOWED.some((pattern) => pattern.test(file));
