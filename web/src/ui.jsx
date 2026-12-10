// Compact shadcn/ReUI primitives over radix-ui.
import { forwardRef } from "react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { cva } from "class-variance-authority";
import { Select as S, Tabs as T, Dialog as D, ScrollArea as SA } from "radix-ui";
import { Check, ChevronDown, X } from "lucide-react";

export const cn = (...inputs) => twMerge(clsx(inputs));

export const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-sm font-medium transition-[color,background-color,border-color,box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground shadow-2xs hover:bg-primary/90",
        outline: "bg-muted text-foreground hover:bg-hover",
        ghost: "text-muted-foreground hover:bg-muted hover:text-foreground",
      },
      size: {
        sm: "h-8 px-2.5 text-[13px] max-lg:h-9",
        xs: "h-7 gap-1 rounded-md px-2 text-xs [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm": "size-7.5 [&_svg:not([class*='size-'])]:size-4 max-lg:size-9",
        "icon-xs": "size-6.5 [&_svg:not([class*='size-'])]:size-3.5 max-lg:size-8",
      },
    },
    defaultVariants: { variant: "default", size: "sm" },
  },
);
export const Button = forwardRef(({ className, variant, size, ...p }, ref) => <button ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...p} />);

// Borderless status pills: a soft tint carries the tone ("outline" is a white chip for use on a grey fill).
const TONES = {
  secondary: { light: "bg-muted text-muted-foreground", outline: "bg-background text-muted-foreground" },
  success: { light: "bg-emerald-500/10 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-400", outline: "bg-background text-emerald-700 dark:text-emerald-400" },
  warning: { light: "bg-amber-500/12 text-amber-700 dark:bg-amber-400/10 dark:text-amber-400", outline: "bg-background text-amber-700 dark:text-amber-400" },
  destructive: { light: "bg-rose-500/10 text-rose-600 dark:bg-rose-400/12 dark:text-rose-400", outline: "bg-background text-rose-600 dark:text-rose-400" },
  info: { light: "bg-sky-500/10 text-sky-700 dark:bg-sky-400/10 dark:text-sky-400", outline: "bg-background text-sky-700 dark:text-sky-400" },
  violet: { light: "bg-violet-500/10 text-violet-700 dark:bg-violet-400/10 dark:text-violet-400", outline: "bg-background text-violet-700 dark:text-violet-400" },
};
export const Badge = ({ variant = "secondary", appearance = "light", className, ...p }) => (
  <span className={cn("inline-flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-[11px] font-medium leading-none [&_svg]:size-3 [&_svg]:shrink-0", TONES[variant][appearance], className)} {...p} />
);
// A soft paper sheet: no frame, a #fafafa fill lifts it off the white page.
export const Card = ({ className, ...p }) => <div className={cn("min-w-0 rounded-xl bg-subtle text-foreground", className)} {...p} />;
export const Skeleton = ({ className, ...p }) => <div className={cn("animate-pulse rounded-md bg-muted", className)} {...p} />;
export const Input = forwardRef(({ className, ...p }, ref) => (
  <input ref={ref} className={cn("h-8.5 w-full min-w-0 rounded-xl bg-muted px-3 text-[13px] transition-[color,background-color,box-shadow] outline-none placeholder:text-dim hover:bg-hover focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-foreground/[0.06] max-lg:h-10 max-lg:text-sm", className)} {...p} />
));

export const ScrollArea = forwardRef(({ className, viewportClassName, children, ...p }, ref) => (
  <SA.Root className={cn("relative min-w-0 overflow-hidden", className)} {...p}>
    <SA.Viewport ref={ref} className={cn("size-full rounded-[inherit] outline-none [&>div]:!block [&>div]:!w-full [&>div]:max-w-full [&>div]:min-w-0", viewportClassName)}>{children}</SA.Viewport>
    <SA.Scrollbar orientation="vertical" className="flex w-2 touch-none select-none p-px transition-colors">
      <SA.Thumb className="relative flex-1 rounded-full bg-border-strong/70 hover:bg-border-strong" />
    </SA.Scrollbar>
    <SA.Corner />
  </SA.Root>
));

export const Select = S.Root, SelectValue = S.Value;
export const SelectTrigger = ({ className, children, ...p }) => (
  <S.Trigger className={cn("flex h-8.5 w-fit min-w-0 cursor-pointer items-center justify-between gap-1.5 rounded-xl bg-muted px-3 text-[13px] whitespace-nowrap outline-none transition-[color,background-color,box-shadow] hover:bg-hover focus-visible:ring-2 focus-visible:ring-foreground/[0.08] data-[placeholder]:text-muted-foreground max-lg:h-10 max-lg:text-sm [&_svg]:size-3.5 [&_svg]:shrink-0 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-1.5", className)} {...p}>
    {children}<S.Icon asChild><ChevronDown className="opacity-55" /></S.Icon>
  </S.Trigger>
);
export const SelectContent = ({ className, children, ...p }) => (
  <S.Portal>
    <S.Content position="popper" sideOffset={4} className={cn("relative z-50 max-h-(--radix-select-content-available-height) min-w-[max(9rem,var(--radix-select-trigger-width))] overflow-x-hidden overflow-y-auto rounded-xl bg-card text-foreground shadow-[0_8px_28px_rgba(0,0,0,0.10)] ring-1 ring-black/[0.04] dark:ring-white/[0.06] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-1", className)} {...p}>
      <S.Viewport className="p-1">{children}</S.Viewport>
    </S.Content>
  </S.Portal>
);
export const SelectItem = ({ className, children, ...p }) => (
  <S.Item className={cn("relative flex w-full cursor-pointer items-center gap-2 rounded-lg py-1.5 pr-8 pl-2 text-[13px] outline-none select-none focus:bg-muted data-[disabled]:pointer-events-none data-[disabled]:opacity-50 max-lg:py-2 [&_svg]:size-3.5", className)} {...p}>
    <span className="absolute right-2 flex size-3.5 items-center justify-center text-foreground"><S.ItemIndicator><Check /></S.ItemIndicator></span>
    <S.ItemText>{children}</S.ItemText>
  </S.Item>
);

export const Tabs = T.Root;
// Herdr's clean tabs: soft pills, the active one a #f4f4f4 fill in semibold; no underline, no frame.
export const TabsList = ({ className, ...p }) => <T.List className={cn("flex h-12 w-full items-center gap-1 px-3 text-muted-foreground", className)} {...p} />;
export const TabsTrigger = ({ className, ...p }) => (
  <T.Trigger className={cn("inline-flex h-8 min-w-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13px] outline-none transition-[color] hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:text-foreground data-[state=active]:bg-muted data-[state=active]:font-semibold data-[state=active]:text-foreground", className)} {...p} />
);

const OVERLAY = "fixed inset-0 z-50 bg-black/30 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0";
export const Sheet = D.Root, SheetClose = D.Close, Dialog = D.Root, DialogClose = D.Close;
export const SheetContent = ({ className, children, title, ...p }) => (
  <D.Portal>
    <D.Overlay className={cn(OVERLAY, "backdrop-blur-[2px]")} />
    <D.Content aria-describedby={undefined} className={cn("fixed z-50 flex flex-col gap-0 bg-card shadow-2xl transition ease-out data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:duration-150 data-[state=open]:duration-200 max-lg:inset-x-0 max-lg:bottom-0 max-lg:h-[85dvh] max-lg:overflow-hidden max-lg:rounded-t-2xl max-lg:data-[state=closed]:slide-out-to-bottom max-lg:data-[state=open]:slide-in-from-bottom lg:inset-y-0 lg:right-0 lg:w-[min(760px,90vw)] lg:data-[state=closed]:slide-out-to-right lg:data-[state=open]:slide-in-from-right", className)} {...p}>
      <D.Title className="sr-only">{title}</D.Title>{children}
    </D.Content>
  </D.Portal>
);
export const DialogContent = ({ title, description, children, className }) => (
  <D.Portal>
    <D.Overlay className={OVERLAY} />
    <D.Content className={cn("fixed top-1/2 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-2xl bg-card p-5 shadow-[0_16px_48px_rgba(0,0,0,0.14)] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95", className)}>
      <div className="flex flex-col gap-1 pr-6">
        <D.Title className="text-[15px] font-semibold tracking-tight">{title}</D.Title>
        <D.Description className="text-[13px] leading-relaxed text-muted-foreground">{description}</D.Description>
      </div>
      {children}
      <D.Close className="absolute top-4 right-4 cursor-pointer rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"><X className="size-4" /><span className="sr-only">Close</span></D.Close>
    </D.Content>
  </D.Portal>
);
