// The SignPrism mark shows a signing hand holding a prism that splits light into four colors.
// The same drawing as assets/signprism-mark.svg (the icon scripts draw the app and tray icons from that file; a test
// keeps the two in step). Each part has its own class and color property, so a page can recolor or animate it:
//   --sp-hand       the hand; navy by default, white on the panels (tokens.css)
//   --sp-face-1..4  the prism's faces: cyan, orange, yellow, pink
// Classes: sp-hand, sp-finger (sp-finger-1, sp-finger-2, sp-palm), sp-prism, sp-face (sp-face-1..4).
import { useId } from "react";

/** The drawing's own box, in its units. */
export const MARK_VIEW_BOX = "252 252 520 520";

/** The hand's three shapes: two fingers, then the palm with the thumb and the third finger. */
export const MARK_HAND = [
  { className: "sp-finger sp-finger-1", d: "M350.1,343.6Q348.0,344.1 347.5,346.2Q347.0,348.3 347.0,352.3Q347.0,356.3 347.0,451.3Q347.0,546.3 347.0,550.3Q347.0,554.3 347.5,556.8Q348.0,559.2 349.0,558.0Q349.9,556.8 351.2,553.0Q352.4,549.2 371.5,490.7Q390.5,432.3 391.7,428.5Q393.0,424.6 393.8,420.8Q394.6,416.9 394.0,400.1Q393.5,383.4 390.6,375.1Q387.6,366.9 384.4,362.4Q381.3,357.9 376.1,353.6Q370.9,349.4 365.9,347.0Q360.9,344.7 356.5,343.9Q352.1,343.1 350.1,343.6Z" },
  { className: "sp-finger sp-finger-2", d: "M460.9,277.1Q459.2,277.2 458.1,279.2Q457.0,281.3 455.8,285.1Q454.5,288.9 419.9,394.2Q385.4,499.5 384.1,503.3Q382.9,507.1 383.1,508.5Q383.3,510.0 384.5,509.3Q385.8,508.6 388.2,505.5Q390.7,502.3 431.2,451.4Q471.7,400.4 474.2,397.2Q476.7,394.1 478.0,390.3Q479.3,386.5 485.2,369.4Q491.1,352.3 492.4,348.5Q493.7,344.7 494.7,338.4Q495.7,332.0 495.6,327.1Q495.5,322.2 493.7,315.6Q492.0,309.1 489.8,304.5Q487.7,299.9 484.8,295.8Q481.9,291.7 477.8,287.7Q473.6,283.8 468.1,280.4Q462.6,277.0 460.9,277.1Z" },
  { className: "sp-finger sp-palm", d: "M584.2,287.4Q583.0,287.7 580.5,290.8Q578.0,293.9 483.7,411.5Q389.4,529.1 386.9,532.2Q384.4,535.4 375.2,548.8Q365.9,562.1 361.3,572.9Q356.6,583.7 354.4,593.8Q352.2,603.9 351.6,616.9Q351.1,629.9 353.2,642.3Q355.2,654.7 359.3,665.5Q363.4,676.3 367.3,683.0Q371.2,689.7 375.8,695.9Q380.3,702.2 387.5,709.5Q394.7,716.8 406.8,724.9Q418.9,733.0 431.0,738.0Q443.1,743.0 453.7,745.2Q464.2,747.5 473.2,748.1Q482.2,748.7 489.2,748.1Q496.2,747.5 504.5,746.0Q512.9,744.4 521.9,741.5Q530.9,738.5 545.7,730.9Q560.4,723.3 563.8,721.1Q567.2,719.0 609.3,692.2Q651.3,665.4 654.7,663.2Q658.1,661.1 659.3,659.9Q660.5,658.6 660.1,656.8Q659.7,655.0 657.1,652.1Q654.6,649.2 648.1,644.6Q641.6,639.9 633.7,636.7Q625.8,633.6 617.6,632.8Q609.5,632.1 603.7,633.2Q597.8,634.3 593.1,636.0Q588.3,637.8 584.8,639.7Q581.3,641.6 545.6,661.1Q509.8,680.7 506.3,682.6Q502.8,684.5 495.7,687.8Q488.6,691.2 485.6,691.4Q482.6,691.6 478.0,690.0Q473.5,688.3 470.9,685.7Q468.2,683.0 466.7,679.5Q465.1,675.9 465.0,669.0Q464.8,662.1 465.1,658.1Q465.5,654.1 470.4,592.9Q475.3,531.7 475.6,527.7Q476.0,523.7 477.7,517.7Q479.4,511.7 483.2,507.9Q486.9,504.2 490.9,503.0Q494.9,501.8 500.0,502.7Q505.1,503.5 508.6,505.6Q512.0,507.6 551.6,531.2Q591.3,554.7 594.7,556.8Q598.1,558.8 602.7,561.0Q607.3,563.3 611.9,564.7Q616.6,566.2 624.5,566.9Q632.4,567.7 639.8,566.2Q647.2,564.8 654.2,561.2Q661.2,557.7 665.7,554.2Q670.3,550.8 672.5,548.1Q674.8,545.3 674.3,543.6Q673.8,541.9 670.4,539.7Q667.0,537.6 633.4,515.8Q599.7,494.1 596.3,491.9Q593.0,489.8 582.5,483.7Q572.0,477.6 565.9,474.9Q559.7,472.2 554.8,470.8Q549.8,469.5 543.1,468.3Q536.3,467.1 527.7,467.0Q519.0,466.9 517.7,466.1Q516.5,465.4 517.7,462.9Q518.8,460.5 521.3,457.4Q523.8,454.2 555.4,414.2Q586.9,374.2 589.4,371.0Q591.9,367.9 594.9,363.1Q598.0,358.2 599.6,354.4Q601.3,350.6 603.0,342.6Q604.7,334.5 604.7,328.8Q604.7,323.1 604.0,319.4Q603.4,315.6 601.7,310.8Q600.0,306.0 597.8,302.0Q595.7,298.0 593.1,294.6Q590.5,291.2 588.0,289.2Q585.5,287.1 584.2,287.4Z" },
] as const;

/** The prism's rounded outline: the faces are cut to it. */
export const MARK_PRISM_OUTLINE = "M493.0,524.0 L481.5,669.0 Q481,675 486.3,672.1 L622.2,597.9 Q627.5,595 622.3,592.0 L498.7,521.0 Q493.5,518 493.0,524.0Z";

/** The prism's four faces, each with its color property and the color it has by default. */
export const MARK_FACES = [
  { className: "sp-face sp-face-1", d: "M493.5,518 L534,596 L481,675Z", color: "var(--sp-face-1, #33DCE8)" },
  { className: "sp-face sp-face-2", d: "M493.5,518 L562,557.5 L545,596 L534,596Z", color: "var(--sp-face-2, #F79D5C)" },
  { className: "sp-face sp-face-3", d: "M562,557.5 L627.5,595 L545,596Z", color: "var(--sp-face-3, #FAC231)" },
  { className: "sp-face sp-face-4", d: "M534,596 L627.5,595 L481,675Z", color: "var(--sp-face-4, #E854AC)" },
] as const;

/** The hand's color when nothing sets --sp-hand. */
export const MARK_NAVY = "#142F6A";

/** The mark at `size` pixels. Decorative: the app's name always sits beside it. `className` adds classes to the
 * mark for styling and animation. */
export function AppMark({ size = 22, className }: { size?: number; className?: string }) {
  // Each mark on a page needs its own clip id; React's ids carry characters a url(#…) reference may not.
  const clip = `sp-prism-clip-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox={MARK_VIEW_BOX}
      className={className ? `shrink-0 ${className}` : "shrink-0"}
    >
      <defs>
        <clipPath id={clip}>
          <path d={MARK_PRISM_OUTLINE} />
        </clipPath>
      </defs>
      <g className="sp-hand" fill={`var(--sp-hand, ${MARK_NAVY})`}>
        {MARK_HAND.map((p) => (
          <path key={p.className} className={p.className} d={p.d} />
        ))}
      </g>
      <g className="sp-prism" clipPath={`url(#${clip})`}>
        {MARK_FACES.map((f) => (
          <path key={f.className} className={f.className} fill={f.color} d={f.d} />
        ))}
      </g>
    </svg>
  );
}
