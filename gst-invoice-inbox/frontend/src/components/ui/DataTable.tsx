import type { ReactNode } from "react";

interface DataTableProps {
  title?: ReactNode;
  actions?: ReactNode;
  headers: Array<{ label: string; align?: "left" | "right" | "center" }>;
  children: ReactNode;
  className?: string;
}

/**
 * Clean bordered table container matching the Obisoft surface language.
 */
export function DataTable({ title, actions, headers, children, className = "" }: DataTableProps) {
  return (
    <section
      className={`overflow-hidden rounded-2xl border border-[#EBEBF2] bg-white obisoft-card-shadow ${className}`}
    >
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EBEBF2] px-5 py-3.5">
          <div className="text-sm font-semibold text-[#14131A]">{title}</div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-[#EBEBF2] text-xs">
          <thead className="bg-[#F7F7FB] font-semibold text-[#7C7C8A]">
            <tr>
              {headers.map((h) => (
                <th
                  key={h.label}
                  className={`px-4 py-3 whitespace-nowrap ${
                    h.align === "right"
                      ? "text-right"
                      : h.align === "center"
                        ? "text-center"
                        : "text-left"
                  }`}
                >
                  {h.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EBEBF2]/80 bg-white text-[#14131A]">
            {children}
          </tbody>
        </table>
      </div>
    </section>
  );
}
