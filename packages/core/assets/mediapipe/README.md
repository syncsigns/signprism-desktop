# Hand tracking files

The hand tracker (`src/recorder/handTracker.ts`) loads these from the app's own origin, never from a CDN. Serve this
folder as it is and pass its address as `wasmBaseUrl`, and the model's as `modelUrl`.

| File | Bytes | SHA-256 | From | License |
| --- | --- | --- | --- | --- |
| `vision_wasm_internal.js` | 322,044 | `e7fd9858e8e8f221d9b96eddc11f8e077f263e0b7bbd79d3cbe882b134274f8c` | npm `@mediapipe/tasks-vision@0.10.35`, `wasm/` (https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-0.10.35.tgz) | Apache-2.0 |
| `vision_wasm_internal.wasm` | 11,153,617 | `6a5c64584c2ab61c763b6e204afbdbc7ce1caf7f5216187322bca8df94f646bc` | the same package, `wasm/` | Apache-2.0 |
| `hand_landmarker.task` | 7,819,105 | `fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1` | https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task (Google's model address; `latest` was the same file on 2026-12-16) | Apache-2.0, per the model card ("Model Card Hand Tracking (Lite/Full) with Fairness", Oct 2021) |
| `LICENSE` | 12,331 | `8707eef0533987efc5b155d64761eeb6e20793f50b9bd1a68dad1cf4719d0ed8` | https://raw.githubusercontent.com/google-ai-edge/mediapipe/v0.10.35/LICENSE | |

Total 19.3 MB. Fetched 2026-12-16. The package's tarball integrity is
`sha512-HOvadwVRE6JC+45nyYhmnywnr5h/J8KZvOeUNVOG9q/0875pZgItznFB9bRTvLc264YSJqiZ1NsIpCStJw/egg==`.

Apache-2.0 allows these to be copied into an MIT repo, with this license kept beside them. The 0.10.35 package
names Apache-2.0 in its `package.json` and ships no `LICENSE` or `NOTICE`; `LICENSE` here is MediaPipe's own, from
the same version's tag.

## Why 0.10.35

From 1.0.0, `@mediapipe/tasks-vision` posts usage metrics to `odml.pa.googleapis.com` every minute, and offers no
way to turn that off. 0.10.35 (2026-04-27) is the last version without it. The tracker must send nothing, so the
package is pinned there; `handTracker.test.ts` fails if the pin moves to a version with that code, or if these
files stop matching the package's own.

## Left out

- `vision_wasm_nosimd_internal.*` (10.5 MB): for browsers without WebAssembly SIMD. Every browser the app supports
  has it (Chrome 91, Firefox 89, Safari 16.4). Without it, a browser with no SIMD has no hand tracking, and a tap
  ends the take.
- `vision_wasm_module_internal.*` (11.2 MB): the same code for module workers, which the tracker does not use.
