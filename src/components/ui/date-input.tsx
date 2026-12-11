import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";

function partsOf(value: string): string[] {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? [match[3], match[2], match[1]] : ["", "", ""];
}
export function dateFromParts(parts: string[], min?: string, max?: string): string | null {
  if (!parts.some(Boolean)) return "";
  if (parts[0]?.length !== 2 || parts[1]?.length !== 2 || parts[2]?.length !== 4 || Number(parts[2]) < 1000) return null;
  const iso = `${parts[2]}-${parts[1]}-${parts[0]}`;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0,10) !== iso || (min && iso < min) || (max && iso > max)) return null;
  return iso;
}

type Props = {value: string; onValueChange: (value: string) => void; min?: string; max?: string; required?: boolean; className?: string; id?: string; "aria-label"?: string};
/** Explicit DD/MM/YYYY controls: month completion moves focus to year on Safari too.
 * The native date picker remains available. Invalid drafts never emit an invalid ISO date. */
export function DateInput({ value, onValueChange, min, max, required, className, id, "aria-label": label }: Props) {
  const [parts, setParts] = useState(() => partsOf(value));
  const [invalid, setInvalid] = useState(false);
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const lastEmitted = useRef(value);
  useEffect(() => {
    if (value !== lastEmitted.current) { lastEmitted.current = value; setParts(partsOf(value)); setInvalid(false); }
  }, [value]);
  const emit = (iso: string) => {
    if (lastEmitted.current !== iso) { lastEmitted.current = iso; onValueChange(iso); }
  };
  const commit = (next: string[]) => {
    setParts(next);
    const iso = dateFromParts(next,min,max);
    setInvalid(iso === null);
    if (iso !== null) emit(iso);
  };
  const width = [2,2,4];
  return <div className="min-w-[9.5rem] space-y-1" onBlur={e=>{
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    if (dateFromParts(parts,min,max) === null) { setInvalid(true); emit(""); }
  }}>
    <div role="group" aria-label={label ?? "Date (day, month, year)"} className={cn("flex items-center gap-1 rounded-[14px] border border-input bg-background/60 px-2 min-h-10",invalid&&"border-destructive",className)}>
      {parts.map((part,i)=><div className="flex items-center gap-1" key={i}>
        {i>0 && <span aria-hidden="true" className="text-muted-foreground">/</span>}
        <input ref={el=>{refs.current[i]=el;}} id={i===0?id:undefined} type="text" inputMode="numeric" pattern={i===2?"[0-9]{4}":"[0-9]{2}"} maxLength={width[i]} required={required || parts.some(Boolean)} aria-label={`${label ?? "Date"} ${["day","month","year"][i]}`} aria-invalid={invalid || undefined} value={part} placeholder={["DD","MM","YYYY"][i]} className={cn("bg-transparent text-center text-sm tabular-nums min-w-0 outline-none focus-visible:ring-1 focus-visible:ring-ring rounded",i===2?"w-12":"w-7")}
          onFocus={e=>e.currentTarget.select()}
          onChange={e=>{const digits=e.target.value.replace(/\D/g,"").slice(0,width[i]);const next=parts.map((old,j)=>i===j?digits:old);commit(next);if(digits.length===width[i]&&i<2){refs.current[i+1]?.focus();refs.current[i+1]?.select();}}}
          onKeyDown={e=>{if(e.key==="Backspace"&&!part&&i>0){refs.current[i-1]?.focus();}}}/>
      </div>)}
      <Input type="date" aria-label={`${label ?? "Date"} calendar picker`} value={value} min={min} max={max} className="ml-auto h-8 w-8 min-w-8 border-0 shadow-none p-0 [color:transparent] focus-visible:ring-1" onChange={e=>{setParts(partsOf(e.target.value));setInvalid(false);emit(e.target.value);}} />
    </div>
    {invalid&&<span role="status" className="text-[10px] text-destructive">Enter a valid DD/MM/YYYY date.</span>}
  </div>;
}
