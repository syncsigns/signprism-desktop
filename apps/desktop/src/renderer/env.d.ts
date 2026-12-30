/// <reference types="vite/client" />

import type { SttApi } from "../preload/api";

declare global {
  interface Window {
    stt: SttApi;
  }
}
