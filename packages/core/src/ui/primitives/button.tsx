// Generated fresh with shadcn (new-york, 2.3.0) on 2026-12-16 and restyled: the fills come from tokens.css.
import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

const buttonVariants = cva(
  "st-button inline-flex items-center justify-center gap-2 whitespace-nowrap font-semibold text-white [&_svg]:pointer-events-none",
  {
    variants: {
      variant: {
        /** The context's color, with a ring and a glow: one per panel. */
        main: "st-main rounded-main font-bold",
        /** On a well: everything else. */
        secondary: "st-secondary rounded-btn font-medium",
        /** No fill, for small toggles beside the English. */
        quiet: "st-quiet rounded-[10px] text-white/92",
      },
      size: {
        sm: "min-h-11 px-3 text-[0.8125rem]",
        md: "min-h-11 px-3.5 text-sm",
        lg: "min-h-12 px-[18px] text-[0.9375rem]",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "md",
    },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, asChild = false, type = "button", ...props }, ref) => {
  const Comp = asChild ? Slot : "button";
  return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} type={type} {...props} />;
});
Button.displayName = "Button";

export { Button, buttonVariants };
