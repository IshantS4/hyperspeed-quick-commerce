import { ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';

export function FlowButtonContent({
  children,
  icon = <ArrowRight size={15} />,
}: {
  children: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <>
      <span className="flow-button-label">{children}</span>
      <span className="flow-button-arrow" aria-hidden="true">
        {icon}
      </span>
    </>
  );
}
