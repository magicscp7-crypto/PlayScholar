import { whenReady } from "../shared/ipc/startup";
import React from "react";
import ReactDOM from "react-dom/client";
import "../shared/i18n";
import "../index.css";
import { applyFonts, subscribeFontSettingsChanged } from "../shared/preferences/fonts";
import { applyTheme, subscribeThemeChanged } from "../shared/preferences/theme";
import { ErrorBoundary } from "../shared/components/ErrorBoundary";
import {TaskGateOverlay} from "../shared/components/TodoPanel";
import { OverlayApp } from "./App";

applyTheme();
void subscribeThemeChanged(() => {
  applyTheme();
});

void applyFonts();
void subscribeFontSettingsChanged((next) => {
  void applyFonts(next);
});

void whenReady().then(() => {
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <ErrorBoundary variant="overlay">
        <OverlayApp />
        <TaskGateOverlay/>
      </ErrorBoundary>
    </React.StrictMode>,
  );
});
