/** Native <select> stand-in for the Radix select, which jsdom cannot drive. */
import type { ReactNode } from "react";

export const Select = ({ value, onValueChange, children }: { value?: string; onValueChange: (v: string) => void; children: ReactNode }) => (
  <select value={value} onChange={e => onValueChange(e.target.value)}>
    <option value="" />
    {children}
  </select>
);
export const SelectTrigger = () => null;
export const SelectValue = () => null;
export const SelectContent = ({ children }: { children: ReactNode }) => <>{children}</>;
export const SelectItem = ({ value, children }: { value: string; children: ReactNode }) => <option value={value}>{children}</option>;
