// Compact shadcn/ReUI primitives over radix-ui.
import { forwardRef } from "react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { cva } from "class-variance-authority";
import { Select as S, Tabs as T, Dialog as D, ScrollArea as SA, Progress as P } from "radix-ui";
import { Check, ChevronDown, X } from "lucide-react";

export const cn = (...inputs) => twMerge(clsx(inputs));

export const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-sm font-medium transition-[color,background-color,border-color,box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground shadow-2xs hover:bg-primary/90",
        outline: "border border-border bg-background hover:border-border-strong hover:bg-muted/60 dark:bg-transparent dark:hover:bg-muted/70",
        ghost: "text-muted-foreground hover:bg-muted/75 hover:text-foreground",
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

const TONES = {
  secondary: { light: "bg-muted text-muted-foreground border-transparent", outline: "text-muted-foreground border-border" },
  success: { light: "bg-emerald-500/10 text-emerald-700 border-emerald-500/20 dark:text-emerald-400", outline: "text-emerald-700 border-emerald-500/30 dark:text-emerald-400" },
  warning: { light: "bg-amber-500/10 text-amber-700 border-amber-500/20 dark:text-amber-400", outline: "text-amber-700 border-amber-500/30 dark:text-amber-400" },
  destructive: { light: "bg-rose-500/10 text-rose-700 border-rose-500/20 dark:text-rose-400", outline: "text-rose-700 border-rose-500/30 dark:text-rose-400" },
  info: { light: "bg-sky-500/10 text-sky-700 border-sky-500/20 dark:text-sky-400", outline: "text-sky-700 border-sky-500/30 dark:text-sky-400" },
  violet: { light: "bg-violet-500/10 text-violet-700 border-violet-500/20 dark:text-violet-400", outline: "text-violet-700 border-violet-500/30 dark:text-violet-400" },
};
export const Badge = ({ variant = "secondary", appearance = "light", className, ...p }) => (
  <span className={cn("inline-flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-1.5 text-[11px] font-medium leading-none [&_svg]:size-3 [&_svg]:shrink-0", TONES[variant][appearance], className)} {...p} />
);
export const Card = ({ className, ...p }) => <div className={cn("min-w-0 rounded-xl border border-border bg-card text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.03)] dark:shadow-none", className)} {...p} />;
export const Skeleton = ({ className, ...p }) => <div className={cn("animate-pulse rounded-md bg-muted", className)} {...p} />;
export const Input = forwardRef(({ className, ...p }, ref) => (
  <input ref={ref} className={cn("h-8.5 w-full min-w-0 rounded-md border border-border bg-background px-2.5 text-[13px] transition-[color,border-color,box-shadow] outline-none placeholder:text-muted-foreground/80 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 max-lg:h-10 max-lg:text-sm dark:bg-background/60", className)} {...p} />
));

export const Progress = ({ value, className, indicator }) => (
  <P.Root value={value} className={cn("relative h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}>
    <P.Indicator className={cn("h-full rounded-full bg-primary transition-transform duration-300 ease-out", indicator)} style={{ transform: `translateX(-${100 - Math.max(0, Math.min(100, value || 0))}%)` }} />
  </P.Root>
);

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
  <S.Trigger className={cn("flex h-8.5 w-fit min-w-0 cursor-pointer items-center justify-between gap-1.5 rounded-md border border-border bg-background px-2.5 text-[13px] whitespace-nowrap outline-none transition-[color,background-color,border-color,box-shadow] hover:border-border-strong focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 data-[placeholder]:text-muted-foreground max-lg:h-10 max-lg:text-sm dark:bg-background/60 dark:hover:bg-muted/50 [&_svg]:size-3.5 [&_svg]:shrink-0 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-1.5", className)} {...p}>
    {children}<S.Icon asChild><ChevronDown className="opacity-55" /></S.Icon>
  </S.Trigger>
);
export const SelectContent = ({ className, children, ...p }) => (
  <S.Portal>
    <S.Content position="popper" sideOffset={4} className={cn("relative z-50 max-h-(--radix-select-content-available-height) min-w-[max(9rem,var(--radix-select-trigger-width))] overflow-x-hidden overflow-y-auto rounded-lg border border-border bg-card text-foreground shadow-lg data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-1", className)} {...p}>
      <S.Viewport className="p-1">{children}</S.Viewport>
    </S.Content>
  </S.Portal>
);
export const SelectItem = ({ className, children, ...p }) => (
  <S.Item className={cn("relative flex w-full cursor-pointer items-center gap-2 rounded-md py-1.5 pr-8 pl-2 text-[13px] outline-none select-none focus:bg-muted data-[disabled]:pointer-events-none data-[disabled]:opacity-50 max-lg:py-2 [&_svg]:size-3.5", className)} {...p}>
    <span className="absolute right-2 flex size-3.5 items-center justify-center text-accent"><S.ItemIndicator><Check /></S.ItemIndicator></span>
    <S.ItemText>{children}</S.ItemText>
  </S.Item>
);

export const Tabs = T.Root;
export const TabsList = ({ className, ...p }) => <T.List className={cn("flex h-11 w-full items-stretch gap-1 border-b border-border px-3 text-muted-foreground", className)} {...p} />;
export const TabsTrigger = ({ className, ...p }) => (
  <T.Trigger className={cn("relative inline-flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap px-2 text-[13px] font-medium outline-none hover:text-foreground focus-visible:bg-foreground/[0.04] focus-visible:text-foreground data-[state=active]:text-foreground after:pointer-events-none after:absolute after:inset-x-2 after:bottom-0 after:h-[2px] after:rounded-full after:bg-transparent data-[state=active]:after:bg-foreground", className)} {...p} />
);

const OVERLAY = "fixed inset-0 z-50 bg-black/45 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0";
export const Sheet = D.Root, SheetClose = D.Close, Dialog = D.Root, DialogClose = D.Close;
export const SheetContent = ({ className, children, title, ...p }) => (
  <D.Portal>
    <D.Overlay className={cn(OVERLAY, "backdrop-blur-[2px]")} />
    <D.Content aria-describedby={undefined} className={cn("fixed z-50 flex flex-col gap-0 bg-card shadow-2xl transition ease-out data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:duration-150 data-[state=open]:duration-200 max-lg:inset-x-0 max-lg:bottom-0 max-lg:h-[85dvh] max-lg:rounded-t-2xl max-lg:border-t max-lg:data-[state=closed]:slide-out-to-bottom max-lg:data-[state=open]:slide-in-from-bottom lg:inset-y-0 lg:right-0 lg:w-[min(760px,90vw)] lg:border-l lg:data-[state=closed]:slide-out-to-right lg:data-[state=open]:slide-in-from-right", className)} {...p}>
      <D.Title className="sr-only">{title}</D.Title>{children}
    </D.Content>
  </D.Portal>
);
export const DialogContent = ({ title, description, children, className }) => (
  <D.Portal>
    <D.Overlay className={OVERLAY} />
    <D.Content className={cn("fixed top-1/2 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-xl border border-border bg-card p-5 shadow-xl data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95", className)}>
      <div className="flex flex-col gap-1 pr-6">
        <D.Title className="text-[15px] font-semibold tracking-tight">{title}</D.Title>
        <D.Description className="text-[13px] leading-relaxed text-muted-foreground">{description}</D.Description>
      </div>
      {children}
      <D.Close className="absolute top-4 right-4 cursor-pointer rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"><X className="size-4" /><span className="sr-only">关闭</span></D.Close>
    </D.Content>
  </D.Portal>
);
