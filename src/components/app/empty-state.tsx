import type * as React from "react";
import { Figure, type FigureName } from "@/components/app/figure";
import { cn } from "@/lib/utils";

/**
 * Leerzustand: linksbündig, mit optionaler Aktion. Große Leerzustände
 * bekommen eine hairline-Figur (`figure`), kompakte bleiben ohne.
 */
export function EmptyState({
  title,
  description,
  action,
  figure,
  className,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  figure?: FigureName;
  className?: string;
}) {
  const text = (
    <>
      <p className="text-sm font-medium">{title}</p>
      {description ? (
        <p className="mt-1 max-w-prose text-[13px] text-muted-foreground">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </>
  );

  if (!figure) {
    return <div className={cn("px-4 py-10", className)}>{text}</div>;
  }

  return (
    <div
      className={cn(
        "flex flex-col gap-4 px-4 py-8 sm:flex-row sm:items-center sm:gap-6",
        className,
      )}
    >
      <Figure name={figure} className="w-28 shrink-0 sm:w-32" />
      <div className="min-w-0">{text}</div>
    </div>
  );
}
