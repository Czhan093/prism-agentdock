"use client";
import { useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import { X } from "lucide-react";
import { useI18n } from "@/lib/i18n";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

type Variant = "primary" | "ghost" | "quiet" | "danger";
export function Button({ variant = "ghost", className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      {...p}
      className={cx(
        "press inline-flex items-center justify-center gap-1.5 rounded-full text-sm font-medium disabled:pointer-events-none disabled:opacity-40 cursor-pointer",
        variant === "primary" && "h-10 px-5 bg-ink text-white hover:bg-black hover:shadow-[0_6px_20px_-6px_rgba(0,0,0,0.45)]",
        variant === "ghost" && "h-9 px-3.5 bg-white text-ink ring-1 ring-black/10 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:bg-hover hover:ring-black/20",
        variant === "quiet" && "h-8 px-3 bg-hover/80 text-ink/80 hover:bg-[#e9e9e7] hover:text-ink",
        variant === "danger" && "h-9 px-3.5 text-red-600 ring-1 ring-red-200 hover:bg-red-50 hover:ring-red-300",
        className
      )}
    />
  );
}

export function IconButton({ className, label, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      {...p}
      aria-label={label}
      title={label}
      className={cx("press grid size-8 place-items-center rounded-full text-ink/60 hover:text-ink hover:bg-hover cursor-pointer disabled:opacity-40", className)}
    />
  );
}

/** 底线输入框：减少框形 */
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-[13px] font-medium text-muted">{label}</span>
      <div className="mt-1">{children}</div>
      {hint && <span className="mt-1.5 block text-xs text-faint">{hint}</span>}
    </label>
  );
}

const lineInput =
  "w-full bg-transparent border-0 border-b border-line px-0 py-2 text-[15px] outline-none transition-colors placeholder:text-faint focus:border-ink";

export function Input({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} className={cx(lineInput, className)} />;
}
export function TextArea({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...p} className={cx(lineInput, "resize-none min-h-[2.5rem] max-h-64 leading-relaxed", className)} />;
}

export function Modal({ open, onClose, children, width = "max-w-lg" }: { open: boolean; onClose: () => void; children: ReactNode; width?: string }) {
  const { t } = useI18n();
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <div className="absolute inset-0 bg-black/20 backdrop-blur-[2px] animate-fade" onClick={onClose} />
      <div className={cx("relative w-full rounded-3xl bg-white p-7 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.25)] animate-pop max-h-[88vh] overflow-y-auto", width)}>
        <IconButton label={t("common.close")} onClick={onClose} className="absolute right-4 top-4">
          <X size={16} />
        </IconButton>
        {children}
      </div>
    </div>
  );
}

export function Dot({ color, size = 8 }: { color: string; size?: number }) {
  return <span className="inline-block shrink-0 rounded-full" style={{ background: color, width: size, height: size }} />;
}

export function Avatar({ name, color, size = 28 }: { name: string; color: string; size?: number }) {
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full font-semibold text-white"
      style={{ background: color, width: size, height: size, fontSize: size * 0.42 }}
    >
      {[...name][0]?.toUpperCase()}
    </span>
  );
}

export const AGENT_COLORS = ["#4f46e5", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#ec4899", "#8b5cf6", "#334155"];

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-full bg-hover p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cx(
            "press rounded-full px-3.5 py-1.5 text-[13px] font-medium cursor-pointer",
            value === o.value ? "bg-white text-ink shadow-sm" : "text-muted hover:text-ink"
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
