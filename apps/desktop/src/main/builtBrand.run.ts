// The main process's first import (builtBrand.ts): it runs before core's brand.ts reads the environment.
import { app } from "electron";
import { useBuiltBrand } from "./builtBrand";

/** The brand's settings as the build had them: written in by electron.vite.config.ts. */
declare const __STT_BUILT_BRAND__: Record<string, string>;

useBuiltBrand(process.env, __STT_BUILT_BRAND__, app.isPackaged);
