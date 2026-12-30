// Generated fresh with shadcn (new-york, 2.3.0) on 2026-12-16 and restyled for the navy well.
import * as React from "react";
import { cn } from "./cn";

const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<"textarea">>(({ className, ...props }, ref) => {
  return (
    <textarea
      className={cn(
        "st-well flex min-h-[96px] w-full resize-y border border-white/20 px-3 py-2 text-[1.125rem] leading-normal text-white placeholder:text-white/60 disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      ref={ref}
      {...props}
    />
  );
});
Textarea.displayName = "Textarea";

export { Textarea };
