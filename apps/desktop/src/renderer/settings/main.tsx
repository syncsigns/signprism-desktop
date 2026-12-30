// The settings window's page: SettingsApp, with what the app holds now.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { strings } from "@signtype/core";
import "@signtype/core/tokens.css";
import "./settings.css";
import { isSection } from "../../shared/sections";
import { SettingsApp } from "./SettingsApp";

document.title = strings.settings.windowTitle;

const root = document.getElementById("root");
if (!root) throw new Error("The page has no #root");
const api = window.stt.settingsPage;
const hash = location.hash.slice(1);
void Promise.all([api.load(), api.keys(), api.account()]).then(([settings, keys, account]) => {
  createRoot(root).render(
    <StrictMode>
      <SettingsApp initial={{ settings, keys, account }} section={isSection(hash) ? hash : "general"} />
    </StrictMode>,
  );
});
