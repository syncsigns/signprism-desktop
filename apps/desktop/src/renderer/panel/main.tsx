import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { strings } from "@signtype/core";
import "@signtype/core/tokens.css";
import "./panel.css";
import { ClipSourceProvider } from "@signtype/core/ui";
import { clipSource } from "../clipSource";
import { App } from "./App";

document.title = strings.app.name;

const root = document.getElementById("root");
if (!root) throw new Error("The page has no #root");

void Promise.all([window.stt.panelInfo(), window.stt.settings()]).then(([info, settings]) => {
  // "off": no blur material behind the window, and the camera panel is drawn solid.
  document.documentElement.dataset.glass = info.glass;
  // "window": every panel takes the window's own corners, since the material stays behind each stage (Windows).
  document.documentElement.dataset.corners = info.windowCorners ? "window" : "own";
  createRoot(root).render(
    <StrictMode>
      <ClipSourceProvider source={clipSource}>
        <App info={info} initial={settings} />
      </ClipSourceProvider>
    </StrictMode>,
  );
});
