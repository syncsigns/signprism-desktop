/**
 * How the panels move. Motion marks a change of state or shows the camera is live, and nothing else: only the
 * camera's edge and its dot loop, and nothing else runs longer than 400 ms. tokens.css holds the same numbers, and
 * turns all of it off when the system asks for reduced motion.
 */
export const MOTION = { riseMs: 320, fadeMs: 200, pressMs: 150, tickMs: 350, breatheMs: 3200, ease: "cubic-bezier(.2,.8,.2,1)" } as const;
