import { Check } from 'lucide-react';
import type { ReactNode } from 'react';

export interface FlowStep {
  num: number;
  label: string;
  description: string;
}

interface ShareFlowCardProps {
  railTitle: string;
  steps: FlowStep[];
  activeStep: number;
  completed?: boolean;
  footerItems: string[];
  children: ReactNode;
}

/**
 * Neutral Carbon two-column card with a left vertical timeline stepper rail.
 */
export function ShareFlowCard({
  railTitle,
  steps,
  activeStep,
  completed = false,
  footerItems,
  children,
}: ShareFlowCardProps) {
  return (
    <section className="grid grid-cols-1 overflow-hidden rounded-xl border border-border bg-card sm:grid-cols-12">
      <aside className="border-b border-border bg-muted p-6 sm:col-span-4 sm:border-r sm:border-b-0">
        <p className="mb-5 font-mono text-[10px] tracking-widest text-muted-foreground uppercase">
          {railTitle}
        </p>
        <ol className="relative space-y-5">
          {steps.map((step, index) => {
            const isDone = activeStep > step.num || (completed && step.num === activeStep);
            const isCurrent = activeStep === step.num && !completed;
            const isLast = index === steps.length - 1;

            return (
              <li key={step.num} className="relative flex items-start gap-3">
                {!isLast && (
                  <span
                    aria-hidden="true"
                    className={`absolute top-4 left-[5px] h-[calc(100%+0.75rem)] w-px ${
                      isDone ? 'bg-foreground/40' : 'bg-border'
                    }`}
                  />
                )}
                <span
                  aria-hidden="true"
                  className={`relative z-10 mt-0.5 flex h-3 w-3 shrink-0 items-center justify-center rounded-full ${
                    isCurrent
                      ? 'bg-primary ring-4 ring-primary/15'
                      : isDone
                        ? 'bg-foreground text-background'
                        : 'border border-neutral-600 bg-background'
                  }`}
                >
                  {isDone && <Check className="h-2 w-2 stroke-[3]" />}
                </span>
                <div className="min-w-0">
                  <div
                    className={`text-xs leading-tight ${
                      isCurrent
                        ? 'font-semibold text-primary'
                        : isDone
                          ? 'font-medium text-foreground'
                          : 'font-medium text-muted-foreground'
                    }`}
                  >
                    {step.label}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-neutral-500">
                    {step.description}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </aside>

      <div className="flex flex-col justify-between gap-5 p-6 sm:col-span-8 sm:p-7">
        <div className="flex flex-col gap-5">{children}</div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 font-mono text-[11px] text-muted-foreground tabular-nums">
          {footerItems.map((item) => (
            <span key={item}>{item}</span>
          ))}
        </div>
      </div>
    </section>
  );
}
