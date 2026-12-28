import * as React from 'react';
import {
  formatInstituteBrandHeading,
  getInstitutePoweredByLine,
} from '@/lib/constants/branding';

interface InstituteBrandHeadingProps {
  instituteName?: string | null;
  instituteId?: string | null;
  fallbackName?: string;
  headingClassName?: string;
  poweredByClassName?: string;
  className?: string;
}

/**
 * Reusable institute identity block.
 * Displays "Powered by NextGen ERP Solutions Private Limited" directly beneath
 * MY ERP HUB branding ONLY — never added to Next-Gen or Techno Pad / Tecopad.
 */
export function InstituteBrandHeading({
  instituteName,
  instituteId,
  fallbackName,
  headingClassName = 'text-lg font-bold text-slate-900 leading-tight',
  poweredByClassName = 'text-[11px] font-medium text-slate-500 leading-snug',
  className = '',
}: InstituteBrandHeadingProps) {
  const heading = formatInstituteBrandHeading(instituteName, instituteId, fallbackName);
  const poweredBy = getInstitutePoweredByLine(instituteName, instituteId);

  return (
    <div className={className}>
      <div className={headingClassName}>{heading}</div>
      {poweredBy && <p className={poweredByClassName}>{poweredBy}</p>}
    </div>
  );
}
